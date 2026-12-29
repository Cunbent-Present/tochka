#!/usr/bin/env python3
"""Проверяет, правда ли у заведений нет своего сайта (в OpenStreetMap поле «сайт» часто просто не заполнено).

Запускается каждый день на GitHub (см. .github/workflows/sites.yml), понемногу — сначала непроверенные.

Как проверяет заведение без своего сайта:
  1. Домен по названию: «OldBoy» → oldboy.ru, oldboy.com, old-boy.ru… Сайт засчитывается, только если
     на странице есть название заведения или его телефон (чтобы не принять чужой или припаркованный домен).
  2. ВКонтакте — если ссылка на сообщество уже известна и задан секрет VK_SERVICE_KEY: читаем поле «Сайт»
     сообщества (groups.getById, сервисный ключ — без входа в чей-то аккаунт).
  3. Сайт-визитка Яндекс Бизнеса — пробуем поддомен по полному названию и подтверждаем только
     полным телефоном или адресом филиала, чтобы не спутать одноимённые заведения.
Ссылку из ВК на Taplink, YCLIENTS, DIKIDI и т. п. считаем онлайн-записью, а не сайтом.

Результат: data/checks/<регион>.json — {id: [итог, ссылка, дата, как проверяли]}
  итог: "own" — нашли свой сайт, "rec" — онлайн-запись, "none" — сайт не нашли,
        "unknown" — поиск не завершён из-за недоступности источников.
  как: "d" — домен, "v" — ВКонтакте, "c" — сайт-визитка, "b" — сайт сети от компании.
  При замене неработающей ссылки пятое поле хранит её исходный адрес из OSM.
Точка подмешивает это в карточки и в оценку клиента. Данные © участники OpenStreetMap, лицензия ODbL.
"""
import json
import html
import math
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(DATA, "checks")
UA = "Mozilla/5.0 (compatible; TochkaSiteCheck/1.0; +https://tochka-klient.ru/)"
BUDGET_MIN = float(os.environ.get("BUDGET_MIN", "150"))
RECHECK_DAYS = 30
STARTED = time.time()

SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://aficnrxwryphxdgjmyfx.supabase.co")
VK_KEY = os.environ.get("VK_SERVICE_KEY", "").strip()

SITE_TAGS = ("website", "contact:website", "url")
# соцсети, онлайн-запись и каталоги — это не свой сайт (как в site-info.js)
SOCIAL = re.compile(r"(^|\.)(vk\.com|vk\.ru|vkontakte\.ru|instagram\.com|t\.me|telegram\.me|wa\.me|ok\.ru|youtube\.com|"
                    r"tiktok\.com|facebook\.com|2gis\.ru|2gis\.biz|business\.site|yandex\.ru|avito\.ru|zoon\.ru|flamp\.ru)$", re.I)
# Поддомены clients.site — сайты-визитки Яндекс Бизнеса; проверяем их доступность как сайты.
BOOKING = re.compile(r"(^|\.)(taplink\.(cc|ws|at|ru)|yclients\.com|dikidi\.(net|ru|app)|linktr\.ee|booksy\.com|sonline\.su|"
                     r"easyweek\.(io|ru)|arnica\.pro|beauty\.dikidi\.net|n\d+\.yclients\.com|bio\.link|mssg\.me|hipolink\.(me|net))$", re.I)
PARKED = re.compile(r"домен\s+(продается|продаётся|не\s+делегирован|зарегистрирован)|domain\s+(is\s+)?(for\s+sale|parked)|"
                    r"sedoparking|domain\s+parking|reg\.ru/domain|купить\s+домен|сайт\s+в\s+разработке", re.I)
# слова, которые есть почти в каждом названии — по ним домен не угадать
GENERIC = {"барбершоп", "барбер", "салон", "красоты", "студия", "студии", "маникюр", "маникюра", "ногтей", "парикмахерская",
           "парикмахер", "бьюти", "beauty", "barbershop", "barber", "salon", "studio", "studia", "nail", "nails", "bar", "spa",
           "спа", "тату", "tattoo", "массаж", "massage", "brow", "brows", "lash", "lashes", "бровей", "ресниц", "и", "the", "by",
           "центр", "мастерская", "кабинет", "room", "house", "club", "клуб", "shop", "lab", "лаб", "lounge", "point"}
GENERIC.update({"кафе", "кофейня", "ресторан", "пекарня", "цветы", "зоомагазин", "ветклиника", "coffee", "cafe", "restaurant", "bakery"})
TR = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
              ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s", "t", "u", "f", "h",
               "ts", "ch", "sh", "sch", "", "y", "", "e", "yu", "ya"]))


def translit(s):
    return "".join(TR.get(c, c) for c in s.lower())


def host_of(url):
    try:
        return urllib.parse.urlsplit(url if re.match(r"^[a-z]+://", url, re.I) else "https://" + url).hostname or ""
    except ValueError:
        return ""


def kind_of(url):
    h = host_of(url).removeprefix("www.")
    if not h:
        return None
    if BOOKING.search(h):
        return "rec"
    if SOCIAL.search(h):
        return "social"
    return "own"


def name_words(name):
    words = re.findall(r"[a-zа-яё0-9]+", name.lower().replace("ё", "е"))
    return [w for w in words if w not in GENERIC]


def domain_candidates(name):
    """Несколько вариантов домена по названию; пусто, если название слишком общее."""
    words = name_words(name)
    if not words:
        return []
    lat = [translit(w) for w in words]
    joined, dashed = "".join(lat), "-".join(lat)
    if len(joined) < 4 or not re.fullmatch(r"[a-z0-9-]+", dashed):
        return []
    bases = [joined] + ([dashed] if dashed != joined else [])
    if "h" in joined and any("х" in w for w in words):   # «х» пишут и как h, и как kh
        bases.append(joined.replace("h", "kh"))
    return [f"{b}.{tld}" for b in bases[:3] for tld in ("ru", "com")]


def minisite_candidates(name, phone, tags=None):
    """Адреса Яндекс Бизнеса проверяем только при наличии данных для сверки филиала."""
    tags = tags or {}
    has_phone = any(len(re.sub(r"\D", "", p)) >= 10 for p in re.split(r"[;,]", phone or ""))
    has_address = bool(tags.get("addr:street") and tags.get("addr:housenumber"))
    if not (has_phone or has_address) or not name_words(name):
        return []
    words = re.findall(r"[a-zа-яё0-9]+", name.lower().replace("ё", "е"))
    if not 1 <= len(words) <= 4:
        return []
    slug = "-".join(translit(w) for w in words)
    return [f"{slug}.clients.site"] if 4 <= len(slug) <= 50 and re.fullmatch(r"[a-z0-9-]+", slug) else []


BEAUTY = re.compile(r"стрижк|барбер|маникюр|педикюр|ногт|парикмахер|окрашиван|салон|бров|ресниц|массаж|спа\b|тату|"
                    r"космет|запис|barber|haircut|manicure|nail|beauty|salon|lash|brow|massage|tattoo|spa\b", re.I)
BUSINESS = {
    "cafe": r"кофе|кофейн|кафе|меню|ресторан|кухн|coffee|cafe|menu",
    "restaurant": r"ресторан|меню|кухн|restaurant|menu",
    "bakery": r"пекар|выпечк|хлеб|булоч|bakery|bread",
    "florist": r"цвет|букет|флорист|flower|florist",
    "pet": r"зоотовар|зоомагазин|корм|питомц|pet",
    "veterinary": r"ветеринар|ветклиник|животн|veterinar",
}


def business_pattern(tags):
    tags = tags or {}
    key = tags.get("amenity") or tags.get("shop")
    return re.compile(BUSINESS[key], re.I) if key in BUSINESS else BEAUTY


def stem(s):
    """Основа названия города или региона для поиска на странице: «Калининградская область» → «калинингр»."""
    w = re.findall(r"[а-яё]+", (s or "").lower().replace("ё", "е"))
    w = [x for x in w if x not in ("область", "край", "республика", "автономный", "округ", "город", "г")]
    return w[0][:max(4, len(w[0]) - 3)] if w else ""


def town_of(tags, region_town):
    return stem(tags.get("addr:city", "")) or region_town


def minisite_near(text, coords, max_distance_m=150):
    """Сверяет координаты карточки Яндекс Бизнеса с точкой заведения в OSM."""
    if not coords:
        return False
    lat, lon = coords
    for link in re.findall(r'href=["\'](https?://(?:www\.)?yandex\.ru/maps[^"\']+)', html.unescape(text), re.I):
        try:
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query)
            site_lon, site_lat = map(float, query.get('ll', [''])[0].split(','))
            if not (-90 <= site_lat <= 90 and -180 <= site_lon <= 180):
                continue
            north = math.radians(site_lat - lat)
            east = math.radians(site_lon - lon) * math.cos(math.radians(lat))
            if 6371000 * math.hypot(north, east) <= max_distance_m:
                return True
        except (TypeError, ValueError):
            continue
    return False


def page_matches(text, name, phone, town, tags=None, require_identity=False, coords=None):
    """Совпадение полного телефона или названия, сферы бизнеса и города."""
    t = html.unescape(text).lower().replace("ё", "е")
    phones = {re.sub(r"\D", "", p)[-10:] for p in re.split(r"[;,]", phone or "")}
    phones = {p for p in phones if len(p) == 10}
    page_phones = {re.sub(r"\D", "", p)[-10:] for p in re.findall(r"\+?\d[\d\s().-]{8,22}\d", t)}
    if phones & page_phones:
        return True
    words = name_words(name)
    # Разные апострофы, пробелы и дефисы допустимы, часть чужого слова — нет.
    def contains_name(parts):
        pattern = r"[\s.'’‘ʼ&-]*".join(map(re.escape, parts))
        return bool(pattern and re.search(r"(?<!\w)" + pattern + r"(?!\w)", t))
    has_name = contains_name(words) or contains_name([translit(w) for w in words])
    basic_match = has_name and bool(business_pattern(tags).search(t)) and bool(town) and town in t
    if require_identity:
        tags = tags or {}
        street = (tags.get("addr:street") or "").lower().replace("ё", "е")
        house = (tags.get("addr:housenumber") or "").lower()
        if not basic_match:
            return False
        if street and house:
            # Совпадение номера отдельно от улицы слишком слабое; ищем их рядом.
            return bool(re.search(re.escape(street) + r".{0,60}?\b" + re.escape(house) + r"\b", t, re.S))
        return minisite_near(text, coords)
    return basic_match


def fetch_page(url, timeout=8):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        if "html" not in (r.headers.get("Content-Type") or "html"):
            return r.geturl(), ""
        raw = r.read(300_000)
    return r.geturl(), raw.decode("utf-8", errors="ignore")


def check_domain(name, phone, town, tags=None, detailed=False, coords=None):
    """Сетевые ошибки сохраняем отдельно от завершённого поиска без совпадений."""
    domains = domain_candidates(name) + minisite_candidates(name, phone, tags)
    completed = 0
    for dom in domains:
        for scheme in ("https", "http"):
            try:
                final, text = fetch_page(f"{scheme}://{dom}/")
            except urllib.error.HTTPError as e:
                if e.code in (404, 410):
                    completed += 1
                    break
                continue
            except urllib.error.URLError as e:
                reason = getattr(e, "reason", None)
                if isinstance(reason, socket.gaierror) and reason.errno == socket.EAI_NONAME:
                    completed += 1
                    break
                continue
            except Exception:
                continue
            completed += 1
            minisite = dom.endswith(".clients.site")
            if text and not PARKED.search(text[:20000]) and kind_of(final) == "own" and page_matches(text, name, phone, town, tags, require_identity=minisite, coords=coords):
                return {"url": final, "complete": True, "how": "c" if minisite else "d"} if detailed else final
            break   # домен ответил, но это не их сайт — http уже не пробуем
    return {"url": "", "complete": bool(domains) and completed == len(domains)} if detailed else ""


TAPLINK = re.compile(r"(^|\.)taplink\.(cc|at|ws|ru)$", re.I)


def link_alive(url):
    """Открывается ли указанный у заведения сайт или Taplink.
    True — да, False — точно нет (домена не существует, 404, припаркован, Taplink кинул на свою главную),
    None — не понять (сервер не ответил вовремя); сохраняем как unknown."""
    for attempt in range(3):   # сервер не успел ответить — пробуем ещё, с паузой
        try:
            final, text = fetch_page(url, timeout=15)
            break
        except urllib.error.HTTPError as e:
            return False if e.code in (404, 410) else None
        except urllib.error.URLError as e:
            reason = getattr(e, "reason", None)
            if isinstance(reason, socket.gaierror) and reason.errno == socket.EAI_NONAME:
                return False
        except Exception:
            pass
        time.sleep(4 * (attempt + 1))
    else:
        return None
    host = host_of(final)
    if TAPLINK.search(host) and not host.endswith(".taplink.ws"):
        # удалённую страницу Taplink перекидывает на свою главную (taplink.at/en/)
        return urllib.parse.urlsplit(final).path.strip("/") not in ("", "en", "ru")
    return not PARKED.search(text[:20000])


def vk_sites(screen_names):
    """Поле «Сайт» сообществ ВКонтакте: {screen_name: site}. Нужен сервисный ключ VK_SERVICE_KEY."""
    out = {}
    names = sorted(set(screen_names))
    for i in range(0, len(names), 400):
        q = urllib.parse.urlencode({"group_ids": ",".join(names[i:i + 400]), "fields": "site", "access_token": VK_KEY, "v": "5.199"})
        try:
            with urllib.request.urlopen(urllib.request.Request("https://api.vk.com/method/groups.getById?" + q,
                                                               headers={"User-Agent": UA}), timeout=30) as r:
                data = json.load(r)
        except Exception as e:
            print(f"  ВКонтакте не ответил: {e}", file=sys.stderr, flush=True)
            continue
        if "error" in data:
            print(f"  ВКонтакте: {data['error'].get('error_msg')}", file=sys.stderr, flush=True)
            break
        groups = (data.get("response") or {}).get("groups") or data.get("response") or []
        for g in groups:
            for key in (g.get("screen_name"), f"club{g.get('id')}", f"public{g.get('id')}"):
                if key:
                    out[key.lower()] = (g.get("site") or "").strip()
        time.sleep(0.4)
    return out


def vk_search_candidates(name, town):
    """Возможные публичные сообщества по названию и городу; это подсказки, не подтверждённые совпадения."""
    if not name or not name.strip():
        return []
    query = " ".join(x.strip() for x in (name, town) if x and x.strip())
    if not VK_KEY or not query:
        return []
    q = urllib.parse.urlencode({"q": query, "type": "page", "count": 5, "access_token": VK_KEY, "v": "5.199"})
    with urllib.request.urlopen(urllib.request.Request("https://api.vk.com/method/groups.search?" + q,
                                                       headers={"User-Agent": UA}), timeout=30) as r:
        data = json.load(r)
    if "error" in data:
        err = data["error"]
        raise RuntimeError(f"groups.search: {err.get('error_msg', 'ошибка API')} (код {err.get('error_code', '?')})")
    response = data.get("response") or {}
    items = response.get("items") or response.get("groups") or []
    out = []
    for g in items[:5]:
        gid = g.get("id")
        screen = (g.get("screen_name") or "").strip()
        url = "https://vk.com/" + screen if screen else (f"https://vk.com/club{gid}" if gid else "")
        title = (g.get("name") or "").strip()
        if url and title:
            out.append({"name": title[:120], "url": url})
    return out


def vk_screen_name(link):
    m = re.search(r"(?:vk\.com|vk\.ru|vkontakte\.ru)/([A-Za-z0-9_.]+)", link or "") or re.fullmatch(r"@?([A-Za-z0-9_.]+)", link or "")
    return m.group(1).lower() if m else ""


def vk_links():
    """Телефоны и ссылки на ВК заведений: {id: (phone, vk)}. Они лежат в Supabase (place_contacts), а не в открытых файлах."""
    key = os.environ.get("SUPABASE_SECRET_KEY", "")
    m = re.search(r"sb_secret_[A-Za-z0-9_\-]+|eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+", key)
    if not m:
        return {}
    key = m.group()
    headers = {"apikey": key, "User-Agent": UA, **({"Authorization": "Bearer " + key} if key.startswith("eyJ") else {})}
    out, start = {}, 0
    while True:
        url = SUPABASE_URL.rstrip("/") + f"/rest/v1/place_contacts?select=id,phone,vk&order=id&offset={start}&limit=1000"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                rows = json.load(r)
        except Exception as e:
            print(f"Контакты из Supabase не получены: {e}", file=sys.stderr, flush=True)
            return out
        out.update({r["id"]: (r.get("phone") or "", r.get("vk") or "") for r in rows})
        if len(rows) < 1000:
            return out
        start += 1000


def push(msg):
    if os.environ.get("GIT_PUSH") != "1":
        return
    import subprocess
    sh = lambda *a: subprocess.run(a, cwd=ROOT, capture_output=True, text=True)
    sh("git", "add", "data/checks")
    if sh("git", "diff", "--cached", "--quiet").returncode == 0:
        return
    sh("git", "commit", "-m", msg)
    for _ in range(3):
        sh("git", "pull", "--rebase", "-X", "theirs", "origin", "main")
        if sh("git", "push", "origin", "HEAD:main").returncode == 0:
            print("  (сохранено на GitHub)", flush=True)
            return
        time.sleep(10)


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def site_url(site):
    return site if not site or re.match(r"^https?://", site, re.I) else "https://" + site


def same_site(a, b):
    return bool(a and b and site_url(a).rstrip("/") == site_url(b).rstrip("/"))


def main():
    os.makedirs(OUT, exist_ok=True)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    stale = (datetime.now(timezone.utc) - timedelta(days=RECHECK_DAYS)).strftime("%Y-%m-%d")
    contacts = vk_links()
    vk = {pid: v for pid, (_, v) in contacts.items() if v} if VK_KEY else {}
    print(f"Телефонов из Supabase: {sum(1 for p, _ in contacts.values() if p)}", flush=True)
    if VK_KEY:
        print(f"Ссылок на ВКонтакте в базе: {len(vk)}", flush=True)
    else:
        print("Секрета VK_SERVICE_KEY нет — ВКонтакте не проверяю, только домены.", flush=True)

    regions = {r["slug"]: r.get("name", "") for r in read_json(os.path.join(DATA, "index.json")).get("regions", [])}
    files = sorted(f for f in os.listdir(DATA) if f.startswith("ru-") and f.endswith(".json"))
    done_total = found_total = 0
    for fname in files:
        if (time.time() - STARTED) / 60 > BUDGET_MIN:
            print("Время запуска вышло — остальное проверю в следующий раз.", flush=True)
            break
        slug = fname[:-5]
        path = os.path.join(OUT, fname)
        checks = read_json(path) if os.path.exists(path) else {}
        rows = read_json(os.path.join(DATA, fname))
        region_town = stem(regions.get(slug, ""))
        links = checks.setdefault("_links", {})   # {id: ["ok" | "dead" | "unknown", дата, проверенный URL]}
        vk_candidates = checks.setdefault("_vk_candidates", {})  # {id: {d, items}} — возможные сообщества, не подтверждённые совпадения
        todo, link_todo = [], []
        tags_by_id, coords_by_id = {}, {}
        sources, targets, phones = {}, {}, {}
        for pid, _lat, _lon, t in rows:
            tags_by_id[pid] = t
            coords_by_id[pid] = (_lat, _lon)
            phone = (contacts.get(pid) or ("", ""))[0] or t.get("phone") or t.get("contact:phone") or ""
            phones[pid] = "" if phone == "*" else phone
            site = re.split(r"\s*;\s*", next((t[k] for k in SITE_TAGS if t.get(k)), ""))[0]   # несколько через «;» — первый
            sources[pid] = site_url(site)
            old = checks.get(pid)
            previous = links.get(pid, [])
            # Замена относится только к конкретному старому URL. Свежие правки OSM важнее.
            if old and old[0] in ("own", "rec") and old[1]:
                replaced = old[4] if len(old) > 4 else ""
                if not replaced and len(previous) >= 3 and previous[0] == "dead" and old[2] >= previous[1]:
                    replaced = previous[2]  # старый формат отчёта
                if kind_of(site) != "own" or same_site(site, replaced):
                    if kind_of(site) == "own" and not same_site(site, old[1]):
                        checks[pid] = old[:4] + [sources[pid]]
                    site = old[1]
            target = targets[pid] = site_url(site)
            recent = len(previous) >= 3 and same_site(previous[2], target) and previous[1] > stale and previous[0] != "unknown"
            if site and kind_of(site) in ("own", "rec") and not recent:
                link_todo.append((pid, target))

        # 0) указанные сайты и Taplink — живы ли
        dead = 0
        if link_todo:
            with ThreadPoolExecutor(max_workers=6) as pool:   # Taplink не любит много запросов сразу
                alive = list(pool.map(lambda x: link_alive(x[1]), link_todo))
            for (pid, checked_url), ok in zip(link_todo, alive):
                links[pid] = ["unknown" if ok is None else "ok" if ok else "dead", today, checked_url]
                dead += ok is False
            print(f"  мёртвых ссылок: {dead}", flush=True)

        # Ищем замену сразу после подтверждённой ошибки, даже без ВК.
        # Таймаут сам по себе не позволяет заменить сайт.
        dead_urls = {}
        for pid, t in tags_by_id.items():
            target, phone, name = targets[pid], phones[pid], t.get("name", "")
            link = links.get(pid, [])
            if len(link) >= 3 and link[0] == "dead" and same_site(link[2], target):
                dead_urls[pid] = target
            if pid not in dead_urls and kind_of(target) == "own":
                continue
            old = checks.get(pid)
            if old and old[2] > stale:
                negative = old[0] in ("none", "unknown")
                new_minisite = negative and "c" not in (old[3] if len(old) > 3 else "") and minisite_candidates(name, phone, t)
                retry = pid in dead_urls and (not negative or old[2] < link[1])
                if not (new_minisite or retry):
                    continue
            todo.append((pid, name, phone, town_of(t, region_town)))
        if not todo and not link_todo:
            continue
        print(f"{slug}: ищу сайт у {len(todo)}, проверяю ссылки у {len(link_todo)}", flush=True)

        # 1) ВКонтакте: поле «Сайт» у известных сообществ
        by_vk = {}
        sites = {}
        names = {pid: vk_screen_name(vk[pid]) for pid, *_ in todo if pid in vk}
        names = {pid: n for pid, n in names.items() if n}
        if names:
            sites = vk_sites(names.values())
            for pid, n in names.items():
                s = sites.get(n, "")
                if s:
                    first = re.split(r"[\s,;]+", s)[0]
                    k = kind_of(first)
                    if k in ("own", "rec") and not same_site(first, dead_urls.get(pid)):
                        by_vk[pid] = [k, first if re.match(r"^https?://", first) else "https://" + first, today, "v"]

        # 1б) Поиск возможных сообществ по названию и городу. Кандидаты не считаются подтверждёнными
        # и не меняют результат проверки сайта — пользователь сам сверяет страницу с заведением.
        if VK_KEY:
            searched = found_candidates = 0
            for pid, name, _phone, town in todo:
                if pid in vk:
                    continue
                old_candidate = vk_candidates.get(pid) or {}
                if old_candidate.get("d", "") > stale:
                    continue
                try:
                    candidates = vk_search_candidates(name, town)
                except Exception as e:
                    print(f"  ВКонтакте: {e}; поиск кандидатов остановлен до следующего запуска", file=sys.stderr, flush=True)
                    break
                vk_candidates[pid] = {"d": today, "items": candidates}
                searched += 1
                found_candidates += bool(candidates)
                time.sleep(0.4)
            if searched:
                print(f"  поиск ВК: {searched} заведений, кандидаты для {found_candidates}", flush=True)

        # 2) домен по названию — параллельно, у каждого сайта свой сервер
        rest = [x for x in todo if x[0] not in by_vk or by_vk[x[0]][0] != "own"]
        with ThreadPoolExecutor(max_workers=24) as pool:
            results = list(pool.map(lambda x: check_domain(x[1], x[2], x[3], tags_by_id[x[0]], detailed=True,
                                                    coords=coords_by_id[x[0]]), rest))
        for (pid, name, phone, _town), result in zip(rest, results):
            url = result["url"]
            if url:
                checks[pid] = ["own", url, today, result.get("how", "d")]
                links[pid] = ["ok", today, url]
            elif pid in by_vk:
                checks[pid] = by_vk[pid]
            elif domain_candidates(name) or minisite_candidates(name, phone, tags_by_id[pid]) or pid in names:
                vk_checked = pid in names and names[pid] in sites
                has_domain = bool(domain_candidates(name) or minisite_candidates(name, phone, tags_by_id[pid]))
                complete = (not has_domain or result["complete"]) and (pid not in names or vk_checked)
                method = ("d" if domain_candidates(name) else "") + ("v" if vk_checked else "") + ("c" if minisite_candidates(name, phone, tags_by_id[pid]) else "")
                checks[pid] = ["none" if complete else "unknown", "", today, method]
            # слишком общее название без ВК — проверить нечем, ничего не пишем
        for pid, v in by_vk.items():
            if v[0] == "own":
                checks[pid] = v

        for pid in dead_urls:
            found_site = checks.get(pid)
            if (found_site and found_site[0] in ("own", "rec") and kind_of(sources[pid]) == "own"
                    and not same_site(sources[pid], found_site[1])):
                checks[pid] = found_site[:4] + [sources[pid]]

        found = sum(1 for pid, *_ in todo if pid in checks and checks[pid][0] in ("own", "rec") and checks[pid][2] == today)
        done_total += len(todo); found_total += found
        with open(path, "w", encoding="utf-8") as f:
            json.dump(checks, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        print(f"  нашёл сайт или запись: {found}", flush=True)
        push(f"Проверка сайтов: {slug} ({today})")

    push(f"Проверка сайтов ({today})")
    print(f"Готово: проверено {done_total}, найдено сайтов и записи {found_total}", flush=True)


if __name__ == "__main__":
    main()
