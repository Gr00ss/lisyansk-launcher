# Lisyansk Launcher

Лаунчер Minecraft Java Edition для серверов **Lisyansk** и **LisyanskTEST**. Он входит в аккаунт Lisyansk, синхронизирует клиентскую сборку и по кнопке **Play** запускает Minecraft с автоподключением к выбранному серверу. Интерфейс работает на Electron и EJS.

| Сервер | Игровой адрес | ID в дистрибутиве |
| --- | --- | --- |
| Lisyansk | `lisyansk.xyz:25565` | `lisyansk-main` |
| LisyanskTEST | `lisyansk.xyz:25566` | `lisyansk-test-main` |

Текущая сборка использует **Minecraft 1.21.1**, **NeoForge 21.1.265** и **Java 21**. Оба сервера используют один опубликованный набор файлов. Генератор определяет версии Minecraft и NeoForge из профиля сборки.

## Запуск из исходников

Установи Node.js 22 и выполни в корне репозитория.

```bash
npm ci
npm start
```

Для разработки версия Node.js указана в [.nvmrc](.nvmrc), а версии зависимостей зафиксированы в [package-lock.json](package-lock.json). Для игры требуется 64-разрядная Java 21. Её можно выбрать в настройках лаунчера или установить через предложенный лаунчером диалог.

Для входа нужен один аккаунт Lisyansk с доступом к серверу. [Страница входа Lisyansk](https://auth.lisyansk.xyz/login)

## Как работает лаунчер

- **Авторизация.** Лаунчер обращается к minecrauth на `auth.lisyansk.xyz`. Minecraft использует агент authlib-injector 1.2.8. Лаунчер проверяет SHA‑256 агента перед запуском. Если агента нет в установщике или локальном кэше, лаунчер скачивает его из релиза authlib-injector.
- **Автоподключение.** После нажатия **Play** лаунчер подготавливает Java и файлы игры, затем передаёт Minecraft адрес выбранного сервера через Quick Play.
- **Обновление клиента.** Лаунчер читает [манифест файлов](https://packs.lisyansk.xyz/client/manifest.json) и [индекс дистрибутива](https://packs.lisyansk.xyz/client/distribution.json). Первый запуск скачивает недостающие файлы. При смене релиза лаунчер сравнивает хеши, скачивает новые и изменённые файлы целиком, проверяет их SHA‑256 и удаляет файлы предыдущего релиза, исчезнувшие из манифеста.
- **Настройки и сохранения.** Дельта-синхронизация управляет `common/` и `distribution.json` в каталоге данных. Игровые экземпляры и сохранения лежат в `instances/`. Файлы из `common/instance-defaults/` копируются в экземпляр только при отсутствии соответствующего файла.
- **Обновление лаунчера.** Установленная версия проверяет обновления через electron-updater. Индекс игры и установщики публикуются независимо. [Релизы лаунчера](https://github.com/Gr00ss/lisyansk-launcher/releases)

На Windows каталог данных по умолчанию — `%APPDATA%\.lisyansklauncher`. В нём хранится в том числе `client-state.json` с версией и хешами последней успешной синхронизации. Конфигурация лаунчера хранится отдельно, в `%APPDATA%\Lisyansk Launcher\config.json`.

## Discord Rich Presence

После входа на игровой сервер настольный Discord показывает логотип проекта, название сервера, время игры и число игроков онлайн. Лаунчер обновляет онлайн каждые 45 секунд и очищает активность при отключении от сервера.

1. В приложении Lisyansk открой **General Information** и скопируй публичный **Application ID**. [Discord Developer Portal](https://discord.com/developers/applications)
2. Открой **Rich Presence → Art Assets** и загрузи [логотип проекта](app/assets/images/SealCircle.png) с именем `lisyansk`.
3. В [шаблоне client/distribution.json](client/distribution.json) публичный ID хранится как строка в корневом поле `discord.clientId`. Если меняешь приложение Discord, обнови это поле и опубликуй новый релиз клиента.

Для локальной проверки в PowerShell можно передать ID только запущенному лаунчеру.

```powershell
$env:LISYANSK_DISCORD_APPLICATION_ID = 'APPLICATION_ID'
npm start
```

Публичного Application ID достаточно для подключения по локальному IPC. [Документация Discord Rich Presence](https://docs.discord.com/developers/discord-social-sdk/development-guides/setting-rich-presence#rich-presence-without-authentication)

## Публикация клиента на AlmaLinux

Понадобятся Node.js 22 или новее, Bash, Caddy и учётная запись с доступом по SSH и SFTP. Выдачу файлов обслуживает `packs.lisyansk.xyz`. Caddy должен иметь доступ на чтение к опубликованным релизам.

### Подготовить каталоги

Выполни команды под пользователем, которым загружаешь файлы по SFTP.

```bash
sudo install -d -m 0755 /srv/packs/lisyansk
sudo install -d -m 0750 -o "$(id -un)" -g "$(id -gn)" /srv/packs/lisyansk/incoming
sudo install -d -m 0755 -o "$(id -un)" -g "$(id -gn)" \
  /srv/packs/lisyansk/public /srv/packs/lisyansk/public/releases
mkdir -p /srv/packs/lisyansk/incoming/source
mkdir -p "$HOME/lisyansk-tools/scripts" "$HOME/lisyansk-tools/client"
node --version
```

`incoming` и `public/releases` должны находиться на одной файловой системе, чтобы публикация могла переключить релиз переименованием каталога.

### Загрузить файлы

| Что загрузить через SFTP | Куда |
| --- | --- |
| Подготовленный каталог `common/` с `assets/`, `libraries/` и `versions/` | `/srv/packs/lisyansk/incoming/source/common/` |
| JAR-файлы модов из рабочей сборки | `/srv/packs/lisyansk/incoming/source/mods/` |
| [Генератор релиза](scripts/generate-neoforge-release.mjs), [генератор манифеста](scripts/generate-client-manifest.mjs) и [скрипт публикации](scripts/publish-client-release.sh) | `~/lisyansk-tools/scripts/` |
| [Шаблон distribution.json](client/distribution.json) | `~/lisyansk-tools/client/distribution.json` |

В `common/versions/` должен быть один профиль NeoForge и соответствующая базовая версия Minecraft с её JSON и JAR. В `common/libraries/` нужны зависимости профиля и сгенерированные JAR-файлы NeoForge и Minecraft. Загружай полный `common/assets/`, включая индекс и все объекты. Если переносишь assets архивом, распакуй его и убери архив из `common/` перед публикацией.

Общие `config/`, `defaultconfigs/` и `resourcepacks/` можно положить в `common/instance-defaults/`. Для текущего набора модов у новых экземпляров используется `common/instance-defaults/config/fml.toml` с `maxThreads = 1`. При ошибке параллельной инициализации SWEM и Player Animator в существующем экземпляре проверь это значение в его `config/fml.toml`.

### Настроить маршруты Caddy

Текущая схема выдаёт активные индексы через `public/current`, а файлы каждого релиза — через `public/releases/<ID>`. Если на домене уже раздаются файлы HMCL, последний блок сохраняет этот маршрут.

```caddyfile
packs.lisyansk.xyz {
    tls {
        dns cloudflare {env.CLOUDFLARE_API_TOKEN}
    }
    encode zstd gzip

    @client_index path /client/distribution.json /client/manifest.json
    handle @client_index {
        uri strip_prefix /client
        root * /srv/packs/lisyansk/public/current
        header Cache-Control "no-store"
        file_server
    }

    handle_path /client/releases/* {
        root * /srv/packs/lisyansk/public/releases
        header Cache-Control "public, max-age=31536000, immutable" {
            match status 2xx
        }
        file_server
    }

    handle {
        root * /srv/packs/hmcl
        header ?Cache-Control "public, max-age=300"
        @hmcl_manifest path /server-manifest.json
        header @hmcl_manifest Cache-Control "no-cache"
        file_server
    }
}
```

После изменения Caddyfile примени его командой `sudo systemctl reload caddy`. Правила Cloudflare для принудительного кэширования должны исключать оба активных индекса. Токен Cloudflare хранится в окружении службы Caddy.

### Выпустить и проверить релиз

После завершения передачи по SFTP запусти скрипт с новым ID. При смене версии мода удали его старый JAR из `incoming/source/mods/` до публикации.

```bash
bash "$HOME/lisyansk-tools/scripts/publish-client-release.sh" mc-1.21.1-r5

readlink -f /srv/packs/lisyansk/public/current
curl -fsSI https://packs.lisyansk.xyz/client/manifest.json
curl -fsSI https://packs.lisyansk.xyz/client/distribution.json
curl -fsSI https://packs.lisyansk.xyz/client/releases/mc-1.21.1-r5/common/versions/1.21.1/1.21.1.jar
```

Скрипт проверяет ресурсы Minecraft, формирует оба индекса и переключает `current` после успешной подготовки релиза. После сообщения `Published` ссылка должна указывать на новый каталог, а проверки HTTPS должны вернуть `200`. Caddy продолжает выдавать релизы без перезагрузки.

Если скрипт сообщает об отсутствующем или повреждённом ресурсе, перепроверь путь под `incoming/source/common/assets/` и замени указанный файл. Если индексы возвращают `404`, проверь цель ссылки `current`. При `403` проверь права Caddy на файлы и родительские каталоги.

### Откат и очистка релизов

Для отката переключи `current` на существующий старый релиз. В примере таким релизом служит `mc-1.21.1-r4`.

```bash
cd /srv/packs/lisyansk/public
test -f releases/mc-1.21.1-r4/manifest.json &&
  ln -s releases/mc-1.21.1-r4 ".rollback-$$" &&
  mv -Tf ".rollback-$$" current
```

Релиз состоит из полного набора файлов на сервере. Сохраняй активный релиз и хотя бы один рабочий релиз для отката. Каталог старого релиза можно удалить после завершения загрузок, использующих его URL. Для каждой новой публикации выбирай новый ID: файлы по старым URL могли остаться в кэше.

## Сборка и выпуск лаунчера

Для локальной сборки Windows x64 на Windows выполни команды в корне репозитория. В `dist/` появятся NSIS-установщик и переносимый EXE.

```bash
npm ci
npm run lint
npm run dist:win -- --publish never
```

Конфигурация electron-builder также предусматривает DMG для macOS и AppImage для Linux. Установщик включает исходные индексы из `client/` и подготовленные ресурсы, если они присутствуют локально. При сборке из чистого репозитория полный игровой клиент скачивается при первом запуске **Play**.

Если Windows блокирует создание символических ссылок при распаковке `winCodeSign`, выполни обычную сборку в среде, где создание ссылок разрешено. Для локальной проверки содержимого пакета можно собрать распакованную Windows-версию без редактирования и подписи EXE.

```bash
npx electron-builder --win --dir --publish never "--config.win.signAndEditExecutable=false"
```

После пуша в `main` GitHub Actions проверяет проект, определяет следующую версию, собирает Windows x64 и публикует релиз с тегом `v<версия>`. Первый выпуск использует версию из `package.json`, если она ещё свободна. Следующие увеличивают patch относительно существующих релизов и тегов. Если в `package.json` задана версия выше, workflow возьмёт её. Версия подставляется в сборку на runner, поэтому не требуется создавать тег или коммитить новый номер для каждого выпуска. Pull request запускает только проверки. [Workflow выпуска](.github/workflows/build.yml)

В [последнем релизе](https://github.com/Gr00ss/lisyansk-launcher/releases/latest) доступны:

- `Lisyansk-Launcher-setup-<версия>.exe` — установщик Windows x64.
- `Lisyansk-Launcher-portable-<версия>.zip` — архив с переносимым EXE. Распакуй архив и запусти EXE. Портативная версия работает без установки, а новая версия скачивается со страницы релизов. Игра и настройки по умолчанию хранятся в тех же каталогах AppData, что и у установленной версии.
- `latest.yml` и `*.exe.blockmap` — служебные файлы автообновления установленной версии.

GitHub Actions публикует релиз после проверки наличия всех четырёх файлов. Workflow использует встроенный токен GitHub с правом `contents: write`.

## Структура репозитория

| Путь | Назначение |
| --- | --- |
| [index.js](index.js) | Главный процесс Electron, окно и автообновление |
| [app/](app/) | Интерфейс EJS, стили, ресурсы и логика лаунчера |
| [app/assets/js/lisyanskconfig.js](app/assets/js/lisyanskconfig.js) | Адреса серверов, авторизации, дистрибутива и настройки Discord |
| [client/](client/) | Версия встроенной загрузочной сборки и шаблоны индексов |
| [scripts/](scripts/) | Генерация индексов и публикация клиентской сборки |
| [electron-builder.yml](electron-builder.yml) | Конфигурация установщиков и канала обновлений |

Зависимости, результаты сборки, игровые файлы, локальные журналы и секреты исключены из Git через [.gitignore](.gitignore). Лицензионное уведомление исходного проекта сохранено в [LICENSE.txt](LICENSE.txt).
