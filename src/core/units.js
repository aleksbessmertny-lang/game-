// Воины и бой. Мощь, цена, время найма и расход хлеба — из таблицы примера [пример].
// Живучести, урона, дальности и скорости в описаниях нет: они заданы здесь [задано заново]
// и подобраны так, чтобы соотношение сил было как у мощи примера.
// Пехота бьёт конницу, конница — стрелков, стрелки — пехоту; таран ломает постройки [пример].
//
// Шаг боя — полсекунды. range2 — квадрат дальности в клетках; cd — шагов между ударами;
// move — шагов на клетку; vs — урон по роду цели в процентах.

export const UNIT_TYPES = ['spearman', 'archer', 'knight', 'ram'];

export const UNITS = {
  spearman: {
    name: 'Копейщик', plural: 'копейщиков', power: 10, cost: { wood: 12, gold: 14 }, minutes: 3, breadPerHour: 7.2,
    needs: null,
  },
  archer: {
    name: 'Лучник', plural: 'лучников', power: 9, cost: { wood: 12, gold: 12 }, minutes: 3, breadPerHour: 6.5,
    needs: null,
  },
  knight: {
    name: 'Рыцарь', plural: 'рыцарей', power: 28, cost: { stone: 18, gold: 38 }, minutes: 8, breadPerHour: 20.2,
    needs: { keep: 2, barracks: 2 }, // [пример]
  },
  ram: {
    name: 'Таран', plural: 'таранов', power: 20, cost: { wood: 96, gold: 16 }, minutes: 6, breadPerHour: 14.4,
    needs: { keep: 3, barracks: 3 }, // [пример]
  },
};

export const BATTLE_UNITS = {
  spearman: { hp: 120, atk: 14, cd: 2, range2: 2, move: 2, vs: { knight: 250, structure: 60 } },
  archer: { hp: 60, atk: 8, cd: 2, range2: 36, move: 2, ranged: true, vs: { spearman: 150, structure: 30 } },
  knight: { hp: 330, atk: 32, cd: 2, range2: 2, move: 1, vs: { archer: 250, structure: 60 } },
  ram: { hp: 450, atk: 90, cd: 4, range2: 2, move: 3, structuresOnly: true, vs: {} },
};

// Прочность построек на 1-м уровне [задано заново]; +10% за уровень [пример].
export const STRUCTURE_HP = { keep: 3000, wall: 1200, gate: 1600, tower: 1500, building: 600, moat: 300, road: 1, pit: 1 };

// Башня [задано заново].
// Навершие на выбор: дальнее (бьёт дальше) или частое (бьёт чаще).
export const TOWER = { atk: 20, cd: 2, range2: 49, farRange2: 81, fastCd: 1 };

// Волчья яма [задано заново]: бьёт первого вошедшего.
export const PIT = { damage: 150 };

export const BATTLE = {
  stepSeconds: 0.5,
  maxSteps: 600,         // пять минут боя
  costPerHp: 100,        // сколько прочности «стоит» одна клетка обхода при выборе пути
  sortieR2: 100,         // гарнизон выходит к врагу, подошедшему к замку ближе 10 клеток
  hungryPenaltyPct: 25,  // [пример] голодное войско бьёт на 25% слабее
  moatSlow: 4,           // во рву пехота идёт вчетверо медленнее
  coverPct: 50,          // [задано заново] пока стена цела, стрелы по гарнизону за ней бьют вдвое слабее
};
