/**
 * Демонстрационные данные для просмотра мобильного приложения и админки.
 *
 * Создает набор, на котором видно все основные экраны: три зала, двух тренеров
 * (у одного есть вход в приложение), пять групп (одна с очень длинным названием,
 * чтобы проверять переносы), 24 спортсмена, занятия за две недели назад и на
 * полторы вперед с отметками посещаемости, периоды оплаты текущего месяца
 * (оплачено, частично, долг), новости, заявку на пробное, аттестацию и турнир.
 *
 * Без этого экраны показывают пустые состояния, а проверять на них нечего.
 *
 * Запускается на чистой базе: `node scripts/reset-demo.mjs`, затем этот скрипт.
 * Требует запущенного API и `SUPERADMIN_*` в `apps/api/.env`.
 *
 * Использование:
 *   node scripts/demo-data.mjs
 *
 * В конце печатает логины для входа: администратор, родитель, тренер.
 */
import { readFileSync } from 'node:fs';

const apiBase = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000/api/v1';

const env = readFileSync(new URL('../apps/api/.env', import.meta.url), 'utf8');
const readEnv = (key) => env.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim();
const superEmail = readEnv('SUPERADMIN_EMAIL');
const superPassword = readEnv('SUPERADMIN_PASSWORD');

if (!superEmail || !superPassword) {
  throw new Error('В apps/api/.env нет SUPERADMIN_EMAIL/SUPERADMIN_PASSWORD');
}

const PARENT = { email: 'parent@octagon.local', password: 'Demo-Parent-2026!' };
const COACH = { email: 'coach@octagon.local', password: 'Demo-Coach-2026!' };

async function api(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }

  if (!response.ok) {
    const hint =
      response.status === 409
        ? '\nПохоже, демо-данные уже есть: сначала node scripts/reset-demo.mjs'
        : '';
    throw new Error(
      `${method} ${path} -> ${response.status}: ${JSON.stringify(payload).slice(0, 300)}${hint}`,
    );
  }
  return payload;
}

const items = (list) => list?.items ?? list;
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const moment = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString();

// 1. Администратор: он создает все остальное.
const { accessToken: token } = await api('/auth/login', {
  method: 'POST',
  body: { email: superEmail, password: superPassword },
});
console.log('администратор вошел');

// Повторный запуск поверх старых данных дал бы дубли и упал бы на середине,
// поэтому проверяем заранее и ничего не создаем.
const existingEmails = items(await api('/users', { token })).map((user) => user.email);
if ([PARENT.email, COACH.email].some((email) => existingEmails.includes(email))) {
  console.error('Демо-данные уже есть. Сначала очистите базу: node scripts/reset-demo.mjs');
  process.exit(1);
}

// 2. Залы. `pnpm db:seed` уже создает один зал без адреса — дополняем его.
let [mainHall] = items(await api('/halls', { token }));
if (mainHall) {
  mainHall = await api(`/halls/${mainHall.id}`, {
    method: 'PATCH',
    body: { address: 'ул. Абая, 150, Алматы', capacity: 30 },
    token,
  });
} else {
  mainHall = await api('/halls', {
    method: 'POST',
    body: { name: 'Основной зал', address: 'ул. Абая, 150, Алматы', capacity: 30 },
    token,
  });
}
const satpaevHall = await api('/halls', {
  method: 'POST',
  body: { name: 'Зал на Сатпаева', address: 'ул. Сатпаева, 22', capacity: 20 },
  token,
});
await api('/halls', { method: 'POST', body: { name: 'Зал Медеу' }, token });
console.log('залы готовы: 3');

// 3. Пользователи с известными паролями: родитель и тренер.
async function createUser({ email, password }, role, firstName, lastName) {
  const invite = await api('/users/invites', { method: 'POST', body: { email, role }, token });
  const user = await api('/auth/accept-invite', {
    method: 'POST',
    body: { token: invite.token, email, password, firstName, lastName },
  });
  return user.userId;
}

const parentUserId = await createUser(PARENT, 'MEMBER', 'Алия', 'Нурланова');
const coachUserId = await createUser(COACH, 'STAFF', 'Серик', 'Ахметов');
console.log('родитель и тренер зарегистрированы');

// 4. Тренеры. Первый связан с аккаунтом — под ним открывается тренерская часть
// мобильного приложения.
const serik = await api('/trainers', {
  method: 'POST',
  body: { firstName: 'Серик', lastName: 'Ахметов', phone: '+7 700 200 20 20', bio: '3 дан, стаж 15 лет' },
  token,
});
const olga = await api('/trainers', {
  method: 'POST',
  body: { firstName: 'Ольга', lastName: 'Ким', phone: '+7 701 300 30 30' },
  token,
});
await api(`/trainers/${serik.id}/account`, {
  method: 'POST',
  body: { userId: coachUserId },
  token,
});
console.log('тренеры созданы, Серик Ахметов связан с аккаунтом');

// 5. Группы. Последняя — с длинным названием и без занятий: на ней видно
// переносы в таблицах и пустое расписание.
const groups = [];
for (const [name, hall, trainer] of [
  ['Дети 5–7 лет, новички', mainHall, serik],
  ['Дети 8–11 лет', mainHall, serik],
  ['Подростки 12–15 лет', satpaevHall, olga],
  ['Взрослые, кумитэ', satpaevHall, olga],
  ['Сборная клуба — подготовка к чемпионату Казахстана 2027', mainHall, serik],
]) {
  const group = await api('/groups', {
    method: 'POST',
    body: { name, hallId: hall.id, description: 'Тренировки 2 раза в неделю' },
    token,
  });
  await api(`/groups/${group.id}/trainers`, {
    method: 'POST',
    body: { trainerId: trainer.id, isPrimary: true },
    token,
  });
  groups.push(group);
}
const regular = groups.slice(0, 4);
console.log(`группы созданы: ${groups.length}`);

// 6. Спортсмены. Вступают в группу 60 дней назад, чтобы прошедшие занятия можно
// было отметить (раньше даты вступления отметка запрещена: ATHLETE_NOT_IN_GROUP).
// Двое последних без группы — для фильтра «Без группы». Одна фамилия очень
// длинная — для проверки переносов.
const people = [
  ['Дамир', 'Нурланов'], ['Алия', 'Смирнова'], ['Артём', 'Волков'], ['София', 'Иванова'],
  ['Иван', 'Лебедев'], ['Мадина', 'Сейткали'], ['Тимур', 'Ким'], ['Аружан', 'Жумабекова'],
  ['Нурсултан', 'Абдрахманов'], ['Камила', 'Ли'], ['Ерлан', 'Касымов'], ['Дана', 'Оспанова'],
  ['Максим', 'Петров'], ['Амина', 'Ахметова'], ['Арсен', 'Тлеубаев'], ['Виктория', 'Морозова'],
  ['Санжар', 'Исаев'], ['Елизавета', 'Попова'], ['Алихан', 'Бекенов'], ['Полина', 'Соколова'],
  ['Константин-Александр', 'Константинопольский-Тимирязев'], ['Жанна', 'Омарова'],
  ['Бекзат', 'Мусин'], ['Милана', 'Ким'],
];
const inGroups = 22;
const athletes = [];
for (const [index, [firstName, lastName]] of people.entries()) {
  const athlete = await api('/athletes', {
    method: 'POST',
    body: {
      firstName,
      lastName,
      gender: index % 2 ? 'FEMALE' : 'MALE',
      birthDate: `${2010 + (index % 8)}-0${1 + (index % 9)}-1${index % 9}`,
      ...(index % 3 === 0 ? { phone: `+7 777 000 00 ${10 + index}` } : {}),
    },
    token,
  });
  athletes.push(athlete);
  if (index < inGroups) {
    await api(`/groups/${regular[index % regular.length].id}/members`, {
      method: 'POST',
      body: { athleteId: athlete.id, joinedAt: day(-60) },
      token,
    });
  }
}

await api(`/athletes/${athletes[0].id}/accounts`, {
  method: 'POST',
  body: { userId: parentUserId, relation: 'PARENT', isPrimary: true },
  token,
});
console.log(`спортсмены созданы: ${athletes.length}, Дамир Нурланов связан с родителем`);

// 7. Расписание: занятия через день с -14 по +10 дней, у каждой группы свое время.
// Прошедшие отмечаются: большинство пришли, каждый пятый пропустил, каждый
// седьмой по уважительной причине — так на графиках видны разные статусы.
const times = [
  ['17:00', '18:00'],
  ['18:00', '19:30'],
  ['19:00', '20:30'],
  ['20:00', '21:30'],
];
let sessionsCount = 0;
let markedCount = 0;
for (let offset = -14; offset <= 10; offset++) {
  for (const [groupIndex, group] of regular.entries()) {
    if ((offset + groupIndex) % 2 !== 0) continue;
    const [startTime, endTime] = times[groupIndex];
    const session = await api('/training-sessions', {
      method: 'POST',
      body: { groupId: group.id, date: day(offset), startTime, endTime, reason: 'Регулярное занятие' },
      token,
    });
    sessionsCount++;
    if (offset > 0) continue;

    const members = athletes.filter(
      (_, index) => index < inGroups && index % regular.length === groupIndex,
    );
    await api(`/training-sessions/${session.id}/attendance`, {
      method: 'PUT',
      body: {
        marks: members.map((athlete, k) => ({
          athleteId: athlete.id,
          status: k % 5 === 0 ? 'ABSENT' : k % 7 === 0 ? 'EXCUSED' : 'PRESENT',
        })),
      },
      token,
    });
    markedCount++;
  }
}
console.log(`занятия созданы: ${sessionsCount}, с отметками: ${markedCount}`);

// 8. Оплата текущего месяца: треть оплатила полностью, треть частично, остальные
// в долгу; у каждого шестого сумма не задана — видно «без суммы».
const now = new Date();
const year = now.getFullYear();
const month = now.getMonth() + 1;
for (const [index, athlete] of athletes.entries()) {
  const period = await api(`/athletes/${athlete.id}/membership-periods/${year}/${month}`, {
    token,
  });
  const periodId = period.id ?? period.period?.id;
  if (index % 6 === 5) continue;
  await api(`/membership-periods/${periodId}`, {
    method: 'PATCH',
    body: { expectedAmount: 15000 },
    token,
  });
  if (index % 3 === 0) {
    await api(`/membership-periods/${periodId}/payments`, {
      method: 'POST',
      body: { amount: 15000, method: 'CASH', comment: 'Абонемент за месяц' },
      token,
    });
  } else if (index % 3 === 1) {
    await api(`/membership-periods/${periodId}/payments`, {
      method: 'POST',
      body: { amount: 7000, method: 'TRANSFER' },
      token,
    });
  }
}
console.log('периоды и оплаты текущего месяца созданы');

// 9. Новости: две опубликованные и черновик.
for (const [title, body, publish] of [
  [
    'Летние сборы 2027',
    'Открыта запись на летние сборы в Бурабае. Стоимость и программа — у тренеров.',
    true,
  ],
  [
    'Аттестация на пояса',
    'Аттестация пройдет в основном зале. Пожалуйста, оплатите взнос заранее.',
    true,
  ],
  ['Черновик: новогодний турнир', 'Текст в работе', false],
]) {
  await api('/news', { method: 'POST', body: { title, body, publish }, token });
}

// 10. Заявка на пробное (публичная форма, без токена), аттестация и турнир.
await api('/trial-requests', {
  method: 'POST',
  body: {
    name: 'Гульнара',
    phone: '+7 705 123 45 67',
    childName: 'Арман',
    childAge: 7,
    comment: 'Хотим попробовать в субботу',
    consent: true,
  },
});
await api('/certification-events', {
  method: 'POST',
  body: { title: 'Зимняя аттестация', scheduledAt: moment(10) },
  token,
});
await api('/competitions', {
  method: 'POST',
  body: { title: 'Кубок Алматы', startsAt: moment(20) },
  token,
});
console.log('новости, заявка, аттестация и турнир созданы');

console.log('\n=== ДАННЫЕ ДЛЯ ВХОДА ===');
console.log(`администратор: ${superEmail} / пароль из SUPERADMIN_PASSWORD в apps/api/.env`);
console.log(`родитель:      ${PARENT.email} / ${PARENT.password}  (ребенок: Дамир Нурланов)`);
console.log(`тренер:        ${COACH.email} / ${COACH.password}  (Серик Ахметов)`);
