# 1C TJ Analytics

Веб-приложение для анализа событий технологического журнала 1С из ClickHouse.

## Архитектура

- **Backend:** Python + FastAPI + clickhouse-connect.
- **Frontend:** HTML, CSS, Vanilla JavaScript.
- **Визуализация:** Apache ECharts.
- **Таблицы:** Tabulator (подключим на следующем этапе).

Frontend отдаётся FastAPI как статические файлы. Браузер обращается к ClickHouse только через Backend API — учётные данные ClickHouse не попадают на клиент.

## Структура

```text
backend/
  app/
    main.py
  requirements.txt
  .env.example
frontend/
  index.html
  assets/
    css/style.css
    js/app.js
```

## Локальный запуск

1. Создать виртуальное окружение Python.
2. Установить зависимости:

   ```bash
   cd backend
   python -m venv .venv
   # Windows: .venv\Scripts\activate
   # Linux/macOS: source .venv/bin/activate
   pip install -r requirements.txt
   ```

3. Скопировать `.env.example` в `.env` и заполнить параметры подключения к ClickHouse.
4. Запустить приложение из каталога `backend`:

   ```bash
   uvicorn app.main:app --reload
   ```

5. Открыть http://127.0.0.1:8000.

Проверка API: http://127.0.0.1:8000/api/health

## Первый этап

Начальный каркас содержит проверку доступности API и ClickHouse, а также обзорные показатели таблицы `NetrebinAA.tj_events_ut_v2`. Аналитические разделы и дополнительные фильтры будут добавляться отдельными этапами.


## Диагностика технологического журнала

- `/performance` — длительность событий ТЖ WMS и УТ, динамика P95 и таблица с сортировкой по длительности по умолчанию.
- `/events` — поиск событий ТЖ WMS и УТ и просмотр деталей.

При раздельном размещении дашборда и `clickhouse-api` добавьте
`diagnostics/(wms|ut)/(events|event|performance)` как альтернативу в существующую
регулярку `location ~ ^/api/(...)$` nginx. Новые GET-маршруты используют тот же
прокси и заголовок ключа, что и API блокировок. Проверьте конфигурацию командой
`sudo nginx -t`, затем примените её через `sudo systemctl reload nginx`.
