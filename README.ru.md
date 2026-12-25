<p align="center">
  <a href="https://opencode.ai">
    <picture>
      <source srcset=".github/assets/logo-ornate-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-ornate-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-ornate-light.svg" alt="OpenCode logo">
    </picture>
  </a>
</p>
<p align="center">Открытый AI-агент для программирования.</p>
<p align="center">
  <a href="https://opencode.ai/discord"><img alt="Discord" src="https://img.shields.io/discord/1391832426048651334?style=flat-square&label=discord" /></a>
  <a href="https://www.npmjs.com/package/@opencode/cli"><img alt="npm" src="https://img.shields.io/npm/v/@opencode/cli?style=flat-square" /></a>
  <a href="https://github.com/anomalyco/opencode/actions/workflows/release.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/anomalyco/opencode/release.yml?style=flat-square&branch=dev" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.br.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.gr.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

[![OpenCode Terminal UI](services/site/public/v1/docs/assets/lander/screenshot.png)](https://opencode.ai)

---

### Чем эта сборка отличается от upstream

Это независимый форк [OpenCode](https://github.com/anomalyco/opencode/tree/dev). Ниже — основные отличия от ветки `dev` оригинального проекта.

#### Сессии и Desktop

- **Поиск по переписке.** На главной странице Desktop поиск идёт по текущему серверу, в палитре поиска — и по другим подключённым серверам. Для поиска по одному проекту откройте его меню на главной и выберите **«Посмотреть историю сессий…»**. Desktop группирует совпадения в названиях и сообщениях по корневым сессиям, включая переписку подагентов. Чтобы перейти к сообщению, нажмите на фрагмент или выберите результат и нажмите Enter. Для индексации текста включите на сервере `experimental.sqlite_fts`.
- **Предпросмотр отката.** Выберите «Только сообщения» или «Сообщения и файлы». До подтверждения Desktop покажет построчные изменения для выбранного варианта. Изменения каждого файла можно свернуть. Если предыдущий откат файлов ещё не закреплён, в предпросмотре видно, какие файлы изменятся при его отмене. При ошибке загрузку можно повторить.
- **История сессии.** Местное время видно у каждого доставленного запроса и ответа, в том числе у нескольких запросов подряд и у сообщений с одной картинкой. При наведении видны дата и время с секундами. Карточки инструментов показывают действие и его статус, а технические детали можно раскрыть.
- **Файлы и изображения.** В просмотрщике можно выделить путь относительно рабочей папки. Длинные пути переносятся на следующую строку. Картинка целиком помещается в миниатюру, а при открытии можно выбрать масштаб по размеру окна или 100%. Если вложение содержит только путь, Desktop читает текущую версию файла через подключённый сервер.
- **Главная страница.** Переходы на главную учитываются в истории «Назад» и «Вперёд». При закрытии последней вкладки открывается главная.
- **Расход контекста.** Панель «Контекст» показывает оценку числа входных токенов в последнем запросе к модели и разбивку по источникам: инструкции, навыки, сообщения, описания и результаты инструментов, медиа.
- **Лимиты подписок.** В заголовке сессии и окне статистики виден остаток недельных лимитов ChatGPT, Claude Code и Fable, если провайдер передаёт эти данные. Desktop обновляет их каждые пять минут и при открытии окна статистики. Чтобы авторизованные клиенты могли видеть лимиты Claude, включите `experimental.claude_subscription_usage` в глобальной конфигурации сервера.

#### Сервер и интеграции

- **Полноценная поддержка Relay для iPhone и iPad.** [Скачайте Relay for OpenCode в App Store](https://apps.apple.com/app/relay-for-opencode/id6838230151) и подключите приложение к серверу этой сборки. С телефона или планшета можно продолжать сессии из Desktop, искать по переписке, диктовать запросы, просматривать изменения файлов перед откатом и управлять вкладкой браузера Desktop.
- **Быстрые ответы.** Если клиент передаёт `metadata.experimental.quickReplies: true` вместе с сообщением, модель может предложить до трёх вариантов продолжения через `quick_replies`. Настройка сохраняется при сжатии контекста. Агент завершает работу, не дожидаясь выбора. При нажатии на кнопку клиент отправляет в чат текст из `prompt`, а если он не задан — подпись кнопки (`label`).
- **[Диктовка](./docs/ios-server-dictation.md).** На macOS во время записи видны таймер и уровень звука. Desktop и Relay могут отправлять аудио в OpenAI через подключённый сервер с его API-ключом. В `experimental.dictation` можно задать несколько языков, свой словарь и включить подсказки из последних сообщений сессии.
- **Управление браузером.** Пока подключённый клиент управляет вкладкой Desktop, действия агента в браузере этой сессии приостанавливаются. Для настройки User-Agent по вкладкам нужен браузерный движок форка (ревизия `76001`). Для обычного просмотра страниц Desktop также принимает движок upstream ревизии `76`.
- **Генерация изображений.** При автоматическом выборе модели `generate_image` отдаёт предпочтение GPT Image 2 по подписке Codex. Если подключён Codex, для использования отдельного платного ключа OpenAI нужно явно указать `model` при вызове, например `openai/gpt-image-2.6-flare` или `openai/gpt-image-2.6-sunburst`. Одной настройки модели по умолчанию для списания с этого ключа недостаточно. Можно задать размер, качество, формат, параметры анимации и маску для редактирования.

#### Терминал и локальная сборка

- **Переход в Desktop.** Команда `opencode session open <sessionID>` открывает сессию через ссылку Desktop `opencode://session/<sessionID>`. Внутри сессии можно опустить ID, чтобы открыть текущую. Нативный CLI на Rust передаёт эту команду TypeScript-версии CLI из форка (`opencode-server` или `opencode`).
- **Терминальный интерфейс.** Боковая панель показывает остаток лимитов OpenAI и время их сброса. В сводке после сжатия контекста указана модель. Сочетания с клавишей-лидером работают в русской раскладке. Ссылки на локальные файлы показывают их в файловом менеджере, а в TUI на Bun под macOS можно [вставлять файлы из Finder](./docs/opentui-fork.md).
- **Сборка для macOS.** [Скрипт локальной подписи](./packages/desktop/script/sign-local-macos.py) включает в Desktop соответствующую версию CLI и подписывает приложение с помощью Developer ID. Чтобы отключить автообновления, при сборке задайте `OPENCODE_DESKTOP_NO_UPDATER=1`.

> [!NOTE]
> Команды установки и ссылки для скачивания ниже относятся к официальным сборкам. Чтобы получить перечисленные изменения, соберите проект из этого репозитория: [CLI и сервер](./CONTRIBUTING.md#development) · [Desktop](./packages/desktop/README.md#run-from-source).

### Установка

```bash
# YOLO
curl -fsSL https://opencode.ai/v2/install | bash

# Менеджеры пакетов
npm i -g @opencode/cli@latest      # или bun/pnpm/yarn
brew install anomalyco/tap/opencode-v2 # macOS и Linux (рекомендуем, всегда актуально)
brew install opencode              # macOS и Linux (официальная формула brew, обновляется реже)
sudo pacman -S opencode            # Arch Linux (Stable)
paru -S opencode-beta              # Arch Linux (Latest from AUR)
mise use -g opencode               # любая ОС
nix run github:anomalyco/opencode  # Nix
```

> [!TIP]
> Перед установкой удалите версии старше 0.1.x.

### Десктопное приложение (BETA)

OpenCode также доступен как десктопное приложение. Скачайте его с [opencode.ai/download](https://opencode.ai/download).

| Платформа             | Загрузка                           |
| --------------------- | ---------------------------------- |
| macOS (Apple Silicon) | `opencode-desktop-mac-arm64.dmg`   |
| macOS (Intel)         | `opencode-desktop-mac-x64.dmg`     |
| Windows               | `opencode-desktop-win-x64.exe`     |
| Linux                 | `.deb`, `.rpm` или AppImage        |

```bash
# macOS (Homebrew)
brew install --cask opencode-desktop
```

#### Каталог установки

Скрипт установки устанавливает OpenCode в `$HOME/.opencode/bin`.

### Agents

В OpenCode есть два встроенных агента, между которыми можно переключаться клавишей `Tab`.

- **build** - По умолчанию, агент с полным доступом для разработки
- **plan** - Агент только для чтения для анализа и изучения кода
  - По умолчанию запрещает редактирование файлов
  - Запрашивает разрешение перед выполнением bash-команд
  - Идеален для изучения незнакомых кодовых баз или планирования изменений

Также включен сабагент **general** для сложных поисков и многошаговых задач.
Он используется внутренне и может быть вызван в сообщениях через `@general`.

Подробнее об [agents](https://opencode.ai/docs/agents).

### Документация

Больше информации о том, как настроить OpenCode: [**наши docs**](https://opencode.ai/docs).

### Вклад

Если вы хотите внести вклад в OpenCode, прочитайте [contributing docs](./CONTRIBUTING.md) перед тем, как отправлять pull request.

### Разработка на базе OpenCode

Если вы делаете проект, связанный с OpenCode, и используете "opencode" как часть имени (например, "opencode-dashboard" или "opencode-mobile"), добавьте примечание в README, чтобы уточнить, что проект не создан командой OpenCode и не аффилирован с нами.

---

**Присоединяйтесь к нашему сообществу** [Discord](https://discord.gg/opencode) | [X.com](https://x.com/opencode)
