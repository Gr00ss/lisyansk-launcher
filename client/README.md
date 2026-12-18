# Клиентский образ

Здесь лежит эталонный клиент, который зашивается в установщик (`extraResources`)
и служит стартовым состоянием для дельта-синхронизации с сервером.

```
client/
  client-version.json    # {"version":"..."} — версия зашитого образа
  manifest.json          # шаблон дельта-манифеста (для генерации серверного)
  distribution.json      # индекс дистрибутива (сервер, моды, версия MC)
  common/                # assets/, libraries/, versions/, modstore/
  instances/             # шаблон инстанса (опционально)
  authlib-injector.jar   # опционально, скачивается CI
```

## Публикация на сервере

1. Заполните `common/` и `distribution.json` эталонным клиентом.
2. Выставьте версию в `client-version.json`.
3. Сгенерируйте манифест:
   ```
   CLIENT_BASE_URL=https://lisyansk.xyz/client/1.0.0/ \
     node scripts/generate-client-manifest.mjs 1.0.0
   ```
   Получится `client-manifest.generated.json`.
4. Загрузите содержимое `client/common/` и `client/distribution.json` в
   `https://lisyansk.xyz/client/1.0.0/` (сохраняя относительные пути), а
   сгенерированный манифест — в `https://lisyansk.xyz/client/manifest.json`.

Лаунчер сравнит хеши из манифеста с локальным состоянием и скачает **только
изменённые файлы**. Пользовательские `instances/` (сохранения, конфиги) не
трогаются.
