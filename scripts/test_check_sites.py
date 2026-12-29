import socket
import json
import tempfile
from pathlib import Path
import unittest
import urllib.error
from unittest.mock import patch

import check_sites as check


class SiteChecks(unittest.TestCase):
    def test_brand_punctuation_and_wrong_matches(self):
        tags = {'amenity': 'cafe'}
        name = "Pho’n’Roll"
        self.assertIn('phonroll.ru', check.domain_candidates(name))
        for title in ["PHO' N' ROLL", "Pho-n-roll", "Phonroll"]:
            self.assertTrue(check.page_matches(title + ' — вьетнамская кухня в Санкт-Петербурге',
                                               name, '', 'санкт', tags))
        for page in ['Phonroller — кафе в Санкт-Петербурге', 'Pho N Roll — кафе в Москве',
                     'Pho N Roll — ремонт телефонов в Санкт-Петербурге']:
            self.assertFalse(check.page_matches(page, name, '', 'санкт', tags))

    def test_dead_site_replaced_without_vk_and_rechecked(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            out = data / 'checks'
            out.mkdir()
            report = out / 'ru-test.json'
            old, new = 'https://www.phonrollcafe.ru', 'https://phonroll.ru/'
            (data / 'index.json').write_text(json.dumps({'regions': [
                {'slug': 'ru-test', 'name': 'Санкт-Петербург'}]}), encoding='utf8')
            (data / 'ru-test.json').write_text(json.dumps([
                [i, 59.94, 30.35, {'name': "Pho'n'Roll", 'amenity': 'cafe',
                                  'contact:website': old if i in ('cached', 'fresh') else 'https://' + i + '.example'}]
                for i in ['cached', 'fresh', 'timeout', 'live']]), encoding='utf8')
            report.write_text(json.dumps({'_links': {'cached': ['dead', '2099-01-01', old]}}), encoding='utf8')
            with patch.multiple(check, DATA=str(data), OUT=str(out), VK_KEY=''), \
                    patch.object(check, 'vk_links', return_value={}), patch.object(check, 'push'), \
                    patch.object(check, 'link_alive', side_effect={old: False, 'https://timeout.example': None,
                                                                  'https://live.example': True}.__getitem__), \
                    patch.object(check, 'fetch_page', return_value=(new, "PHO' N' ROLL — кафе в Санкт-Петербурге")) as fetch:
                check.main()
                saved = json.loads(report.read_text(encoding='utf8'))
                for pid in ['cached', 'fresh']:
                    self.assertEqual(saved[pid][1], new)
                    self.assertEqual(saved[pid][4], old)
                    self.assertEqual(saved['_links'][pid][0], 'ok')
                    saved['_links'][pid][1] = '2020-01-01'
                self.assertNotIn('live', saved)
                self.assertNotIn('timeout', saved)
                self.assertEqual(fetch.call_count, 2)
                report.write_text(json.dumps(saved), encoding='utf8')
                with patch.object(check, 'link_alive', return_value=True) as alive:
                    check.main()
                self.assertEqual([c.args[0] for c in alive.call_args_list].count(new), 2)
                self.assertEqual(fetch.call_count, 2)

    def test_yandex_business_minisite_is_a_website(self):
        self.assertEqual(check.kind_of('https://art-age.clients.site/'), 'own')
        self.assertEqual(check.kind_of('https://yandex.ru/maps/org/1'), 'social')

    def test_matches_non_beauty_businesses(self):
        self.assertTrue(check.page_matches('Зёрна — кофейня в Москве. Меню', 'Зёрна', '', 'моск', {'amenity': 'cafe'}))
        self.assertFalse(check.page_matches('Зёрна — автозапчасти в Москве', 'Зёрна', '', 'моск', {'amenity': 'cafe'}))
        self.assertFalse(check.page_matches('Зёрна — кофейня в Самаре', 'Зёрна', '', 'моск', {'amenity': 'cafe'}))

    def test_minisite_candidate_uses_full_name_and_requires_identity(self):
        self.assertEqual(check.minisite_candidates('Studio.Lime', '+7 931 589 56 50', {'shop': 'beauty'}),
                         ['studio-lime.clients.site'])
        self.assertEqual(check.minisite_candidates('Studio.Lime', '', {'shop': 'beauty'}), [])
        self.assertEqual(check.minisite_candidates('Салон красоты', '+7 931 589 56 50'), [])

    @patch.object(check, 'domain_candidates', return_value=[])
    @patch.object(check, 'fetch_page', return_value=('https://studio-lime.clients.site/',
        'Studio.Lime — салон красоты, Санкт-Петербург, Торжковская улица, 6. +7 931 589 56 50'))
    def test_minisite_confirms_only_matching_branch(self, *_):
        tags = {'shop': 'beauty'}
        found = check.check_domain('Studio.Lime', '+7 931 589 56 50', 'санкт', tags, detailed=True)
        self.assertEqual(found['url'], 'https://studio-lime.clients.site/')
        self.assertEqual(found['how'], 'c')
        wrong_branch = check.check_domain('Studio.Lime', '+7 921 962 20 85', 'санкт', tags, detailed=True)
        self.assertEqual(wrong_branch['url'], '')

    def test_minisite_can_match_a_complete_address_without_phone(self):
        page = 'Studio Lime — салон красоты. Санкт-Петербург, Торжковская улица, 6.'
        tags = {'shop': 'beauty', 'addr:street': 'Торжковская улица', 'addr:housenumber': '6'}
        self.assertTrue(check.page_matches(page, 'Studio.Lime', '', 'санкт', tags, require_identity=True))
        tags['addr:housenumber'] = '8'
        self.assertFalse(check.page_matches(page, 'Studio.Lime', '', 'санкт', tags, require_identity=True))

    def test_minisite_uses_nearby_yandex_coordinates_when_phone_differs(self):
        page = ('Шпалентор — кафе в Санкт-Петербурге. Меню. '
                '<a href="https://yandex.ru/maps?ll=30.390753%2C59.940922&amp;mode=routes">Как доехать</a>')
        tags = {'amenity': 'cafe'}
        self.assertTrue(check.page_matches(page, 'Шпалентор', '+7 911 721-23-23', 'санкт', tags,
                                           require_identity=True, coords=(59.941079, 30.390677)))
        self.assertFalse(check.page_matches(page, 'Шпалентор', '+7 911 721-23-23', 'санкт', tags,
                                            require_identity=True, coords=(59.951079, 30.390677)))

    def test_new_minisite_check_revisits_recent_negative_result_once(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            out = data / 'checks'
            out.mkdir()
            (data / 'index.json').write_text(json.dumps({'regions': [{'slug': 'ru-test', 'name': 'Санкт-Петербург'}]}), encoding='utf-8')
            (data / 'ru-test.json').write_text(json.dumps([
                ['n1', 59.98, 30.30, {'name': 'Studio.Lime', 'shop': 'beauty'}]
            ]), encoding='utf-8')
            (out / 'ru-test.json').write_text(json.dumps({'n1': ['none', '', '2099-01-01', 'd']}), encoding='utf-8')
            with patch.multiple(check, DATA=str(data), OUT=str(out), VK_KEY=''), \
                    patch.object(check, 'vk_links', return_value={'n1': ('+7 931 589 56 50', '')}), \
                    patch.object(check, 'push'), \
                    patch.object(check, 'check_domain', return_value={'url': 'https://studio-lime.clients.site/', 'complete': True, 'how': 'c'}) as search:
                check.main()
            self.assertEqual(search.call_count, 1)
            report = json.loads((out / 'ru-test.json').read_text(encoding='utf-8'))
            self.assertEqual(report['n1'][0], 'own')
            self.assertEqual(report['n1'][3], 'c')

    def test_phone_requires_ten_matching_digits(self):
        self.assertTrue(check.page_matches('Телефон: +7 (900) 123-45-67', 'Зёрна', '8 900 123 45 67', ''))
        self.assertFalse(check.page_matches('Телефон: +7 (999) 123-45-67', 'Зёрна', '+7 900 123 45 67', ''))

    @patch.object(check, 'domain_candidates', return_value=['demo.ru'])
    @patch.object(check, 'fetch_page', side_effect=TimeoutError)
    def test_failed_search_is_not_a_negative_result(self, *_):
        result = check.check_domain('Demo', '', 'моск', detailed=True)
        self.assertFalse(result['complete'])
        self.assertEqual(result['url'], '')

    @patch.object(check, 'domain_candidates', return_value=['demo.ru'])
    @patch.object(check, 'fetch_page', return_value=('https://demo.ru', 'Чужой сайт'))
    def test_completed_search_without_match(self, *_):
        self.assertEqual(check.check_domain('Demo', '', 'моск', detailed=True), {'url': '', 'complete': True})

    @patch.object(check, 'domain_candidates', return_value=['zerna.ru'])
    @patch.object(check, 'fetch_page', return_value=('https://zerna.ru', 'Зёрна — кофейня в Москве'))
    def test_finds_cafe_site(self, *_):
        result = check.check_domain('Зёрна', '', 'моск', {'amenity': 'cafe'}, detailed=True)
        self.assertEqual(result['url'], 'https://zerna.ru')

    @patch.object(check.time, 'sleep')
    @patch.object(check, 'fetch_page', side_effect=urllib.error.URLError(socket.gaierror(socket.EAI_AGAIN, 'Temporary failure')))
    def test_temporary_dns_failure_is_unknown(self, *_):
        self.assertIsNone(check.link_alive('https://example.ru'))

    @patch.object(check, 'fetch_page', side_effect=urllib.error.HTTPError('https://example.ru', 404, '', {}, None))
    def test_deleted_page_is_dead(self, *_):
        self.assertFalse(check.link_alive('https://example.ru'))

    @patch.object(check, 'fetch_page', return_value=('https://example.ru', 'Cafe menu. Free parking available.'))
    def test_parking_amenity_is_not_a_parked_domain(self, *_):
        self.assertTrue(check.link_alive('https://example.ru'))

    def test_report_keeps_checked_url_and_unknown_state(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            out = data / 'checks'
            out.mkdir()
            (data / 'index.json').write_text(json.dumps({'regions': [{'slug': 'ru-test', 'name': 'Москва'}]}), encoding='utf-8')
            (data / 'ru-test.json').write_text(json.dumps([
                ['n1', 55, 37, {'name': 'Cafe', 'website': 'https://example.ru'}],
                ['n2', 55, 37, {'name': 'Zerna', 'amenity': 'cafe'}],
                ['n3', 55, 37, {'name': 'Found before'}],
            ]), encoding='utf-8')
            (out / 'ru-test.json').write_text(json.dumps({'n3': ['own', 'https://found.example.ru', '2026-01-01', 'd']}), encoding='utf-8')
            with patch.multiple(check, DATA=str(data), OUT=str(out), VK_KEY=''), \
                    patch.object(check, 'vk_links', return_value={}), \
                    patch.object(check, 'push'), \
                    patch.object(check, 'link_alive', return_value=None) as alive, \
                    patch.object(check, 'check_domain', return_value={'url': '', 'complete': False}):
                check.main()
            report = json.loads((out / 'ru-test.json').read_text(encoding='utf-8'))
            self.assertEqual(report['_links']['n1'][0], 'unknown')
            self.assertEqual(report['_links']['n1'][2], 'https://example.ru')
            self.assertEqual(report['n2'][0], 'unknown')
            self.assertEqual(report['n3'][1], 'https://found.example.ru')
            self.assertEqual(alive.call_count, 2)


if __name__ == '__main__':
    unittest.main()
