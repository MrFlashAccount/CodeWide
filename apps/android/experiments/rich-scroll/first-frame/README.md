# Первый свайп после открытия RN-ленты

Стенд сравнивает штатное окно LegendList с подготовкой ещё 14 строк со стороны следующего свайпа. В обеих ветках используются одна сборка, один экземпляр списка на открытие и один синтетический Markdown-корпус из 672 строк. Кнопка RN открывает штатный список. Кнопка Ahead закрепляет дополнительные индексы через `alwaysRender` и однократно меняет `dataVersion`, чтобы версия LegendList из этого checkout пересчитала диапазон. Это ограничение конкретного прототипа. Закрепление сохраняется до конца прогона.

Время открытия отсчитывается от отпускания кнопки в работающем приложении до показа первого кадра с текстом строки 0. Анализ сопоставляет событие pre-draw с токеном кадра HWUI и фактическим кадром дисплея в SurfaceFlinger. Штатный и экспериментальный режимы подписываются на один сигнал. Сигнал Android использует frame commit и два следующих callback Choreographer. Эти callback могут опередить представление кадра на дисплее. Поле `prep_after_frame_ms` показывает фактическую разницу в каждом прогоне.

Драйвер в отдельном процессе оболочки Android 15 отправляет касания асинхронно и независимо от приложения. Задержка задаётся относительно frame commit. В результатах записаны момент отправки относительно показа, задержка до обработки ACTION_DOWN приложением, физическая длительность движения, достигнутая строка и самопроверка точности генератора ввода.

Для сопоставления с предыдущим стендом основное окно длится от первого доставленного движения более 12 px до последнего изменения координаты. p95 берётся по всем значениям `FrameCompleted − IntendedVsync` в группе. Пропуски считаются между соседними обновлениями приложения по расписанию дисплея. Задержку перед первым таким обновлением нужно читать отдельно. Анализ сохраняет также метрики для полного пути заданного пальца и для одинакового участка между строками 2 и 12, когда жест его прошёл. В режиме `--audit` нативный обход дерева пишет число прикреплённых строк, верхнюю строку, смещение и scrollY. Аудит запускается отдельно от замера времени.

## Запуск

Нужны свободный авторизованный эмулятор Android 15 с экраном 60 Гц, CodeWide checkout с зависимостями и trace_processor_shell. Путь до ADB и точный serial задаются явно. `build.py` помещает входную точку Metro во временную папку в переданном checkout. Сборка использует Fabric, Hermes и производственный React Compiler. Устанавливается отдельный пакет `dev.codexremote.app.richscrollrnprefetch`.

```sh
lab=apps/android/experiments/rich-scroll/first-frame
out=$(mktemp -d)
python3 "$lab/build.py" "${CW_BENCH_CHECKOUT:?}" "$out/build"
python3 "$lab/driver.py" "$out/driver"
"$ADB" -s "${ANDROID_SERIAL:?}" install -r "$out/build/app-build/outputs/apk/preview/app-preview.apk"
"$ADB" -s "$ANDROID_SERIAL" push "$out/driver/input.jar" /data/local/tmp/cw-rich-input.jar
python3 "$lab/capture.py" "$out/main" --adb "$ADB" --serial "$ANDROID_SERIAL" --pairs 6 --delays 20 600
python3 "$lab/capture.py" "$out/mirror" --adb "$ADB" --serial "$ANDROID_SERIAL" --reverse --pairs 6 --delays 20 600
python3 "$lab/capture.py" "$out/settled" --adb "$ADB" --serial "$ANDROID_SERIAL" --control --pairs 4 --delays 3600
python3 "$lab/capture.py" "$out/audit" --adb "$ADB" --serial "$ANDROID_SERIAL" --audit --pairs 2 --delays 20 600
python3 "$lab/capture.py" "$out/still" --adb "$ADB" --serial "$ANDROID_SERIAL" --quiet --audit --pairs 1 --delays 600
for group in main mirror settled audit still; do
  python3 "$lab/analyze.py" "$out/$group" --processor "${TRACE_PROCESSOR:?}"
done
```

Контроль Jump использует те же RN-компоненты. Драйвер переходит к строке 14, возвращается к строке 0, проверяет положение обеих строк и выполняет первый свайп. Все три режима контроля получают одинаковое время до свайпа и одинаковые диагностические чтения геометрии. Контроль предназначен для исследования причины задержки.

Для отдельной записи RenderThread и Skia запусти capture.py с `--control --pairs 2 --delays 3600 --detailed` в новую выходную папку. Числа для сравнения производительности берутся из прогонов с выключенной детальной трассировкой.
