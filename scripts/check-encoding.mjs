/**
 * Проверка исходников на «кракозябры» (#212).
 *
 * Если файл в UTF-8 однажды прочитать как Windows-1251 и сохранить снова, русский
 * текст превращается в `РџРѕРёСЃРє` вместо «Поиск». Сборка, линтер и тесты такой
 * файл пропускают: это валидный UTF-8 и валидный TypeScript. Так реестр
 * спортсменов месяц показывал нечитаемые подписи (#147).
 *
 * Признак — пары символов, которые не встречаются в русском тексте: «Р» или «С»
 * перед знаком из верхней половины cp1251, а также `вЂ` (бывшие тире и кавычки).
 *
 * Использование: node scripts/check-encoding.mjs
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|dart|md|json|yaml|yml|css|html|prisma|sql)$/;
const MOJIBAKE =
  /Р[ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—™љ›њќћџ°±Ііґµ¶·ё№є»јЅѕї]|С[ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—™љ›њќћџ]|вЂ/u;
const SELF = 'scripts/check-encoding.mjs';

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => EXTENSIONS.test(file) && file !== SELF);

const problems = [];
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (MOJIBAKE.test(line)) {
      problems.push(`${file}:${index + 1}: ${line.trim().slice(0, 80)}`);
    }
  });
}

if (problems.length > 0) {
  console.error('Похоже на текст в неверной кодировке (UTF-8, прочитанный как cp1251):');
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  console.error('Восстановите файл из истории git или перекодируйте строки обратно.');
  process.exit(1);
}

console.log(`Кодировка в порядке: проверено файлов ${files.length}.`);
