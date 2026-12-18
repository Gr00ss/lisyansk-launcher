# Lisyansk Launcher

Официальный лаунчер сервера Lisyansk.

- **Одна авторизация** — `https://auth.lisyansk.xyz/authlib-injector` (minecrauth), с Java-агентом authlib-injector при запуске игры.
- **Один клиент** — полный клиентский образ поставляется целиком и обновляется
  версионированным архивом.
- **Два сервера** — Lisyansk (`lisyansk.xyz:25565`) и LisyanskTEST (`lisyansk.xyz:25566`); после `PLAY` игра сразу подключается к выбранному.
- **Палитра** — `#fc9c42`.

## Разработка

Требуется Node.js 22.

```bash
npm ci
npm start
```

## Сборка

```bash
npm run dist       # все платформы
npm run dist:win   # Windows
```

Установщик включает каталог `client/` с клиентским образом.

Лаунчер обновляется с GitHub Releases (`Gr00ss/lisyansk-launcher`): проверка при
старте и каждые 30 минут, автоматическая загрузка и установка при выходе.
Клиентский образ обновляется через `client-manifest.json` и zip-ассеты релизов
`client-X.Y.Z`. Подробности — в [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Настройка перед релизом

Все внешние адреса собраны в `app/assets/js/lisyanskconfig.js`: сервер
`lisyansk.xyz:25565`, authlib-injector и репозиторий GitHub для обновлений.
