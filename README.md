# ПДР — підготовка до теоретичного іспиту

Сайт для підготовки до теоретичного іспиту з ПДР у ТСЦ МВС (офіційні питання МВС).

## Дані питань

Питання беруться з двох PDF у корені проєкту:

- `tests.pdf` — питання, варіанти, ілюстрації (текстовий PDF);
- `answers.pdf` — таблиця правильних відповідей (скан без тексту).

```sh
npm run import            # tests.pdf + answers.pdf → public/data/questions.json + public/data/images/
npm run import -- --rescan       # пересканувати answers.pdf (інакше береться кеш data/cache)
npm run import -- --skip-images  # не перемальовувати картинки
npm run import -- --review       # аркуші для перевірки відповідей очима: data/cache/review/*.png
```

Після імпорту дивіться звіт `data/import-report.md`.

Як читаються відповіді: у `answers.pdf` немає тексту, тому таблиця розпізнається зі скану
(`scripts/import/answers-*.ts`). Номери питань у таблиці відомі заздалегідь (кожна тема — 1…N),
тож з них скрипт навчає шаблони цифр саме цього скану й ними читає відповіді. Ручні виправлення
(звірені зі сканом) лежать у `data/answer-overrides.json` і мають пріоритет над OCR.

## Розробка

```sh
npm install
npm run dev     # локальний сервер
npm test        # тести (Vitest)
npm run build   # збірка
```
