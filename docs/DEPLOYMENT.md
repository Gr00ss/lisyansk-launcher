# Доставка и обновление Lisyansk Launcher

## Два независимых канала

| Что | Где | Механика |
| --- | --- | --- |
| Лаунчер (exe/dmg/AppImage) | GitHub Releases `Gr00ss/lisyansk-launcher` | `electron-updater`: проверка при старте и каждые 30 мин, авто-загрузка, установка при выходе |
| Клиент Minecraft | **сервер проекта** `https://lisyansk.xyz/client/` | дельта-синхронизация: скачиваются только изменённые файлы |

GitHub используется только для бинарника лаунчера. Клиентская сборка и её
обновления живут на вашем сервере.

## Константы

`app/assets/js/lisyanskconfig.js`:

- `SERVERS` — два доступных сервера: `Lisyansk` (`lisyansk.xyz:25565`, `distroId: lisyansk-main`) и `LisyanskTEST` (`lisyansk.xyz:25566`, `distroId: lisyansk-test-main`). Выбор хранится в `config.json`; индикатор онлайна и автоподключение используют адрес выбранного сервера. `distroId` указывает на запись в `distribution.json`, поэтому позже у серверов могут быть разные сборки.
- `AUTH_BASE_URL = 'https://auth.lisyansk.xyz/authlib-injector'` — metadata
  authlib-injector / minecrauth; эндпоинты `/authserver/*`.
- `AUTHLIB_INJECTOR_JAR_URL`, `AUTHLIB_INJECTOR_JAR_SHA256` — агент 1.2.8.
- `CLIENT_BASE_URL = 'https://lisyansk.xyz/client'` — корень клиентских файлов.
- `CLIENT_MANIFEST_URL = <CLIENT_BASE_URL>/manifest.json`.
- `DISTRO_URL = <CLIENT_BASE_URL>/distribution.json`.
- `GITHUB_REPO` — только для автообновления лаунчера.

## Дельта-синхронизация клиента

### Формат манифеста

`GET https://lisyansk.xyz/client/manifest.json`:

```json
{
  "version": "1.0.0",
  "baseUrl": "https://lisyansk.xyz/client/1.0.0/",
  "files": [
    { "path": "common/versions/1.20.1/1.20.1.jar", "sha256": "<hex>", "size": 12345678 },
    { "path": "common/modstore/fabric-api.jar", "sha256": "<hex>", "size": 987654 },
    { "path": "distribution.json", "sha256": "<hex>", "size": 2048 }
  ],
  "delete": ["common/versions/old/old.jar"]
}
```

- `baseUrl` — каталог, где лежат файлы этой версии (пути из `files` добавляются
  к нему). Можно не указывать — тогда используется `CLIENT_BASE_URL + '/'`.
- `files[].sha256` — SHA-256 файла (обязательно, 64 hex-символа).
- `files[].size` — необязателен, используется только для прогресса.
- `delete` — файлы, которые нужно удалить (устаревшие версии модов и т.п.).

### Локальное состояние

`<userData>/client-state.json`:

```json
{
  "version": "1.0.0",
  "files": { "common/versions/1.20.1/1.20.1.jar": "<sha256>" }
}
```

Лаунчер:
1. При первом запуске копирует зашитый в установщик `client/` в каталог данных
   и один раз хеширует все файлы, чтобы построить начальное состояние.
2. При каждом запуске игры читает серверный манифест.
3. Если `version` совпадает с локальным — ничего не делает.
4. Иначе для каждого файла сравнивает хеш: совпадает и файл есть → пропуск;
   нет → скачивает только его, проверяет SHA-256 и заменяет файл.
5. Удаляет файлы из `delete` и те, которых больше нет в манифесте.
6. Атомарно записывает новое состояние.

Управляются только пути `common/**` и `distribution.json`. Каталог `instances/`
(сохранения, пользовательские конфиги) **не трогается**. Ошибка сети не
блокирует запуск — используется последняя синхронизированная сборка.

### Публикация новой сборки

1. Соберите эталонный клиент и обновите `client/` в репозитории.
2. `client/client-version.json` → новая версия, например `1.0.1`.
3. Сгенерируйте манифест:
   ```
   CLIENT_BASE_URL=https://lisyansk.xyz/client/1.0.1/ \
     node scripts/generate-client-manifest.mjs 1.0.1
   ```
4. Загрузите `client/common/**` и `client/distribution.json` в
   `https://lisyansk.xyz/client/1.0.1/` (относительные пути сохранить).
5. Замените `https://lisyansk.xyz/client/manifest.json` сгенерированным
   `client-manifest.generated.json`.
6. Проверьте: `curl -I https://lisyansk.xyz/client/manifest.json` — без кэша
   или с коротким TTL, иначе лаунчеры увидят старый манифест.

Откат: верните в манифесте предыдущую `version` и `baseUrl` — лаунчер докачает
отличающиеся файлы назад.

## Авторизация и запуск игры

`auth.lisyansk.xyz` — authlib-injector (`minecrauth`). Лаунчер:

1. Логинится через `/authlib-injector/authserver/authenticate`.
2. Кеширует `authlib-injector-1.2.8.jar` в `<userData>/authlib-injector/`
   (вне клиентского образа), проверяет SHA-256.
3. Добавляет JVM-аргумент `-javaagent:<jar>=https://auth.lisyansk.xyz/authlib-injector`.
4. Передаёт сессионный токен и добавляет автоподключение к `lisyansk.xyz:25565`.

Без шага 3 игра проверяла бы токен через Mojang и не подключилась бы.

## Автообновление лаунчера

- `electron-builder.yml` → `publish: github`, owner `Gr00ss`, repo `lisyansk-launcher`.
- `dev-app-update.yml` → тот же репозиторий.
- `index.js` → `autoDownload`, `autoInstallOnAppQuit`, `allowDowngrade = false`,
  проверка при старте в production.
- `uicore.js` → проверка каждые 30 минут и вкладка Updates.

Релиз: увеличить `version` в `package.json`, `npm run dist` с `GH_TOKEN`.
electron-builder загрузит установщики и `latest.yml` в GitHub Releases.

## CI

`.github/workflows/build.yml`:

- job `release` — сборка на Windows/macOS/Linux + публикация в GitHub Releases;
- job `client-manifest` — генерация `client-manifest.generated.json` из `client/`
  (артефакт для загрузки на сервер).

## Чек-лист

- [ ] Адреса в `SERVERS` актуальны (25565 / 25566).
- [ ] `CLIENT_BASE_URL` указывает на ваш сервер, манифест без агрессивного кэша.
- [ ] `client/common/` и `client/distribution.json` — актуальная сборка.
- [ ] Версии в `client-version.json` и манифесте совпадают.
- [ ] SHA-256 в манифесте посчитан по файлам, которые реально выложены.
- [ ] `auth.lisyansk.xyz/authlib-injector` доступен.
- [ ] Версия лаунчера увеличена для релиза.
- [ ] Логотипы не менялись.
