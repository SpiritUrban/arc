# Робота над API ARC

- Починай зі сценарію в основному прикладі `examples/workspace`. Повторюваний код у різних компонентах підказує, який шаблон варто підтримати у фреймворці.
- Описуй сталі правила, варіанти й зв’язки даних у контракті або конфігурації, коли їх використовують кілька частин застосунку. Компонент має переважно відображати дані, визначати текст і підключати дії.
- Оцінюй спрощення за читабельністю коду застосунку, кількістю повторених рішень і тим, наскільки послідовно API структурує схожі сценарії. Технічна перевага має проявлятися в реальному сценарії.
- Застосовуй зміни API одразу в Workspace і перевіряй збірку та поведінку прикладу.

## Research continuity

- Read RESEARCH.md and ROADMAP.md before repeating an experiment. Check the revision and workload in BENCHMARKS.md.
- Preserve user changes and identify a recoverable baseline before architectural edits. Record rejected variants and regressions alongside wins.
- Keep new technical notes in English. Distinguish source bytes from tokens and synthetic DOM timings from browser measurements.
