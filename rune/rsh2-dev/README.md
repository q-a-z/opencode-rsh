# rsh2 Rune для Apple Silicon

Рабочая копия Rune основана на `anomalyco/opencode-rune` `v0.0.0-dev-522`. Клиент и backend запускаются с отдельными профилями. Управление рабочим сервисом OpenCode не требуется.

Форк устанавливается как **OpenCode RSH.app**, команда CLI и вход в TUI — `opencode-rsh`. У фонового сервиса регистрация в `$XDG_STATE_HOME/opencode-rsh/service.json` (для локального канала — `service-local.json`). Обычный HTTP-сервер использует порт 4097 по умолчанию. Конфигурация проекта ищется в `opencode-rsh.json`, `opencode-rsh.jsonc` и `.opencode-rsh/`.

После копирования приложения из DMG в `/Applications` или `~/Applications` первый запуск создаёт `~/.local/bin/opencode-rsh` как ссылку на встроенный TUI-клиент. Для запуска по короткому имени каталог `~/.local/bin` должен быть в `PATH`; существующий файл с этим именем приложение не заменяет.

Для сборки macOS с комплектным CLI передайте путь к собранному `opencode-rsh` в `OPENCODE_RSH_CLI_BINARY`. Без комплектного CLI Rune ищет команду `opencode-rsh` в PATH.

## Выпуски

| Образ | Основа | Notes |
| --- | --- | --- |
| `OpenCode-RSH-0.0.24-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.19` | [Release notes 0.0.24](RELEASE-NOTES-0.0.24-RSH.md) |
| `OpenCode-RSH-0.0.23-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.18` | [Release notes 0.0.23](RELEASE-NOTES-0.0.23-RSH.md) |
| `OpenCode-RSH-0.0.22-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.17` | [Release notes 0.0.22](RELEASE-NOTES-0.0.22-RSH.md) |
| `OpenCode-RSH-0.0.21-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.16` | [Release notes 0.0.21](RELEASE-NOTES-0.0.21-RSH.md) |
| `OpenCode-RSH-0.0.20-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.15` | [Release notes 0.0.20](RELEASE-NOTES-0.0.20-RSH.md) |
| `OpenCode-RSH-0.0.19-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.15` | [Release notes 0.0.19](RELEASE-NOTES-0.0.19-RSH.md) |
| `OpenCode-RSH-0.0.18-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.14` | [Release notes 0.0.18](RELEASE-NOTES-0.0.18-RSH.md) |
| `OpenCode-RSH-0.0.17-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.13` | [Release notes 0.0.17](RELEASE-NOTES-0.0.17-RSH.md) |
| `OpenCode-RSH-0.0.16-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.13` | [Release notes 0.0.16](RELEASE-NOTES-0.0.16-RSH.md) |
| `OpenCode-RSH-0.0.15-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.13` | [Release notes 0.0.15](RELEASE-NOTES-0.0.15-RSH.md) |
| `OpenCode-RSH-0.0.14-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.12` | [Release notes 0.0.14](RELEASE-NOTES-0.0.14-RSH.md) |
| `OpenCode-RSH-0.0.13-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.12` | [Release notes 0.0.13](RELEASE-NOTES-0.0.13-RSH.md) |
| `OpenCode-RSH-0.0.12-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.11` | [Release notes 0.0.12](RELEASE-NOTES-0.0.12-RSH.md) |
| `OpenCode-RSH-0.0.11-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.11` | Память всех проектов, темы и обновлённый интерфейс |
| `OpenCode-RSH-0.0.10-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.10` | Файловый менеджер Artifacts с панелью предпросмотра справа |
| `OpenCode-RSH-0.0.9-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.10` | Artifacts показывает файлы выбранного проекта с его корня |
| `OpenCode-RSH-0.0.8-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.10` | Компактная панель сессий в Inbox, сворачиваемые проекты и метки |
| `OpenCode-RSH-0.0.7-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.10` | Набор шрифтов SFNS + Arial Bold по умолчанию |
| `OpenCode-RSH-0.0.6-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.10` | Исправление верстки очереди |
| `OpenCode-RSH-0.0.5-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.10` | Исправление системного промпта |
| `OpenCode-RSH-0.0.4-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.9` | [Release notes 0.0.4](RELEASE-NOTES-0.0.4-RSH.md) |
| `OpenCode-RSH-0.0.3-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.8` | [Release notes 0.0.3](RELEASE-NOTES-0.0.3-RSH.md) |
| `OpenCode-RSH-0.0.2-macos-arm64-RSH.dmg` | gateway `2.4.5-rsh.7` | [Release notes 0.0.2](RELEASE-NOTES-0.0.2-RSH.md) |
| `OpenCode-RSH-0.0.1-macos-arm64-MCP.dmg` | тег `rsh2-0.0.1-mcp`, gateway `2.4.5-rsh.2` | `RELEASE-NOTES-0.0.1-MCP.md` |

Образ собирается из каталога Rune; без `OPENCODE_RSH_CLI_BINARY` в бандл не попадёт gateway, без
двух `OPENCODE_RSH_MEMORY_*` — процесс памяти и ONNX-модель:

В этом выпуске используется gateway `2.4.5-rsh.19`.

```sh
export OPENCODE_RUNE_VERSION=0.0.24 OPENCODE_RUNE_BUILD_CHANNEL=RSH
export OPENCODE_RSH_CLI_BINARY=rsh2-dev/artifacts/gateway-0.0.24/cli-darwin-arm64/bin/opencode-rsh
export OPENCODE_RSH_MEMORY_BINARY=../graph-memory/target/release/opencode-rsh-memory
export OPENCODE_RSH_MEMORY_MODEL='/Applications/OpenCode RSH.app/Contents/Resources/assets/models/multilingual-minilm-l12-v2'
export DYLD_LIBRARY_PATH="$HOME/.rustup/toolchains/1.99.1-aarch64-apple-darwin/lib"
export PATH="$PWD/target/tmp/bin:$PATH"   # shim mktemp, см. ниже
TMPDIR="$PWD/target/tmp" apps/desktop/scripts/build-app.sh rsh2-dev/artifacts/release-0.0.24
```

В среде, где `mktemp` пишет только в недоступный `/var/folders/…/T/` (маковский `mktemp` не слушает
`TMPDIR`), нужен shim `target/tmp/bin/mktemp`, который делает `-d`/`-t` в каталоге репозитория: без него
`build-app.sh` пропускает копирование комплектного CLI, а `apps/desktop/scripts/link-order.sh` теряет
order-файл — exe линкуется без раскладки функций старта. `DYLD_LIBRARY_PATH` выше нужен `rust-objcopy`:
без него rustc не может вынести символы и оставляет их в exe (116 МБ вместо 103 МБ плюс dSYM-архив).
Без `OPENCODE_RUNE_BUILD_CHANNEL` `--version` печатает `(local)`.

Затем `rsh2-dev/artifacts/release-0.0.24/OpenCode RSH.app` подписывается ad-hoc (`codesign --force --deep --sign -`)
и упаковывается с `OPENCODE_RSH_APP=rsh2-dev/artifacts/release-0.0.24/OpenCode\ RSH.app zsh rsh2-dev/make-dmg.sh` — `hdiutil create -fs APFS -format ULFO -volname
OpenCode-RSH -srcfolder <staging>`, где в `<staging>` лежат `OpenCode RSH.app` и symlink `Applications`
(если указать makehybrid/create источник = сам бандл, на томе окажется голый `Contents`).

Если `create` падает с `newfs_hfs … /dev/rdiskN: Operation not permitted`, дело не в сборке, а в песочнице
команд сессии: в режимах композера `Ask`/`Auto` каждая команда оборачивается в seatbelt-профиль
(`packages/core/src/tool/plugin/shell.ts` → `ComposerOptions.workspaceCommand`, `deny file-write*` и три
подпути), и он закрывает `/tmp`, `$TMPDIR`, `ps` и `/dev/rdisk*`. Режим `Full` профиль не навешивает —
переключение живёт в метаданных сессии (`metadata.rshComposer.permission`, PATCH
`/api/experimental/session/:id/composer`) и в меню permission у композера. Под профилем DMG всё равно
собирается файловой цепочкой: `hdiutil makehybrid -o x.iso -iso -joliet <staging>` → `hdiutil convert
-format UDZO -imagekey zlib-level=9 -o x.dmg x.iso`, ценой битов доступа (ISO9660 их не несёт). Ещё
альтернатива — zip: `ditto -c -k --norsrc --keepParent 'OpenCode RSH.app' …zip` (`--sequesterRsrc` падает
EPERM на ресурсных вилках). Подпись ad-hoc, notarization не делался: при первом запуске Gatekeeper
спросит подтверждение.

## Запуск

Выполнить из каталога Rune:

```sh
cargo build --locked --profile dev-fast --no-default-features --features knobs,office
python3 rsh2-dev/start_backend.py
```

Команда backend печатает каталог с тестовым профилем и адрес на случайном loopback-порту. Каталог хранит отдельные SQLite, конфигурацию, логи и пароль. Чтобы открыть клиент, передать этот каталог:

```sh
python3 rsh2-dev/sandbox.py <scratch> --exe target/dev-fast/opencode-desktop
```

`sandbox.py` проверяет API форка перед запуском. Rune получает явный URL и пароль из закрытого файла, отключает телеметрию и работает в режиме изолированного профиля. Параметр `--profile <путь внутри scratch>` сохраняет настройки между запусками; `--session <ID>` открывает сессию из тестовой базы.

## Что перенесено

- **Providers.** В этом разделе доступны штатные подключения и аккаунты, видимость моделей в раскрывающихся списках провайдеров и выбор модели для заголовков сессий. Здесь же можно добавить провайдера, проверить соединение, изменить URL, ключ или режим API, найти и импортировать несколько моделей за раз, добавить модель по ID и удалить запись из конфигурации. Старый маршрут Models открывает Providers.
- **Prompts.** Нативная страница с серверным реестром, многострочным редактором, состояниями Default/Modified и действием Reset. Изменения хранятся в глобальной конфигурации выбранного rsh2 backend.
- **Внешний вид.** В Preferences доступны независимые слайдеры ширины чата и композера от 30% до 100% с шагом 5%. Старые предустановки ширины переводятся в 35%, 50% и 70%. Таймлайн доходит до нижней границы страницы под полупрозрачным композером. По образцу Element размытие составляет 10 pt, нижняя маска занимает 12 pt, а отступ после последней строки — 16 pt.
- **Телеметрия и обновления.** Экспорт OpenTelemetry отключён. Сборка RSH проверяет последний опубликованный GitHub Release `q-a-z/opencode-rsh`; ZIP-артефакт с SHA-256 digest используется для автоматической замены приложения после проверки bundle ID, версии и подписи. DMG остаётся вариантом ручной установки.

## Проверка

- Собран arm64-клиент Rune. Тестовые сессии открывались из реального изолированного rsh2. Для внешнего вида импортирована синтетическая история из 144 сообщений без обращения к LLM.
- Неверный ключ привёл к 401 на локальном тестовом провайдере. Корректный ключ позволил проверить соединение и позднее загрузить каталог из другого окна Rune. Импорт модели, изменение URL и режима API, удаление последней модели и провайдера подтверждены чтением конфигурации из API.
- Сохранение и сброс системного промпта проверены из Rune с независимым чтением через API.
- Граница таймлайна совпала с нижней границей страницы в окнах 1280 × 820, 900 × 650 и 720 × 650.
- Падение с удалением последней настройки или модели воспроизведено до исправления на HTTP API. После исправления все 6 проверок конфигурации прошли, typecheck Core прошёл.

Этот этап собирает локальный dev-клиент. Установщик и настройки выпуска не входят в этот этап.


Подпись ad-hoc, notarization не делался: при первом запуске Gatekeeper спросит подтверждение.
