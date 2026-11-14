import { describe, expect, it } from 'vitest';
import { nextTargets, type LoggedSet } from '../src/index';
import { exercise, session, shuffled } from './helpers';

/** Doelgewichten per set, bv. [32, 30]. */
function weights(config: ReturnType<typeof exercise>, history: LoggedSet[]) {
  return nextTargets(config, history).map((t) => t.targetWeightKg);
}

describe('double progression — testgevallen uit CLAUDE.md', () => {
  const bench = exercise(); // range 6–10, stap 2, 2 sets

  it('S1 30×11 / S2 30×8 → doelen 32 / 30', () => {
    expect(
      weights(
        bench,
        session(0, [
          [30, 11],
          [30, 8],
        ]),
      ),
    ).toEqual([32, 30]);
  });

  it('daarna 32×8 / 30×10 → 32 / 30', () => {
    const h = [
      ...session(0, [
        [30, 11],
        [30, 8],
      ]),
      ...session(7, [
        [32, 8],
        [30, 10],
      ]),
    ];
    expect(weights(bench, h)).toEqual([32, 30]);
  });

  it('daarna 32×9 / 30×11 → 32 / 32', () => {
    const h = [
      ...session(0, [
        [30, 11],
        [30, 8],
      ]),
      ...session(7, [
        [32, 8],
        [30, 10],
      ]),
      ...session(14, [
        [32, 9],
        [30, 11],
      ]),
    ];
    expect(weights(bench, h)).toEqual([32, 32]);
  });

  const single = exercise({ setCount: 1 });

  it('32×5, 32×6, 32×5 → doel 30 (2 missers in de laatste 3 sessies)', () => {
    const h = [...session(0, [[32, 5]]), ...session(7, [[32, 6]])];
    expect(weights(single, h)).toEqual([32]); // 1 misser: nog niet verlagen
    expect(weights(single, [...h, ...session(14, [[32, 5]])])).toEqual([30]);
  });

  it('32×5, 32×5 → doel 30 (2 missers op rij)', () => {
    expect(weights(single, [...session(0, [[32, 5]]), ...session(7, [[32, 5]])])).toEqual([30]);
  });

  it('exact rep_min en exact rep_max tellen als binnen de range', () => {
    expect(weights(single, session(0, [[32, 6]]))).toEqual([32]);
    expect(weights(single, session(0, [[32, 10]]))).toEqual([32]);
    expect(nextTargets(single, session(0, [[32, 6]]))[0]?.recentMisses).toBe(0);
  });
});

describe('misser-teller', () => {
  const single = exercise({ setCount: 1 });

  it('reset na een verhoging: oude missers tellen niet mee op het nieuwe gewicht', () => {
    const h = [
      ...session(0, [[32, 5]]), // misser op 32
      ...session(7, [[32, 11]]), // → 34
      ...session(14, [[34, 5]]), // 1e misser op 34
    ];
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBe(34);
    expect(t?.recentMisses).toBe(1);
  });

  it('reset na een verlaging: 1 misser op het lagere gewicht verlaagt niet opnieuw', () => {
    const h = [
      ...session(0, [[32, 5]]),
      ...session(7, [[32, 5]]), // → 30
      ...session(14, [[30, 5]]), // 1e misser op 30
    ];
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBe(30);
    expect(t?.recentMisses).toBe(1);
    expect(weights(single, [...h, ...session(21, [[30, 5]])])).toEqual([28]);
  });

  it('venster schuift: alleen de laatste 3 sessies op dit gewicht tellen', () => {
    const h = [
      ...session(0, [[32, 5]]), // misser, valt straks uit het venster
      ...session(7, [[32, 7]]),
      ...session(14, [[32, 7]]),
      ...session(21, [[32, 5]]), // venster = [ok, ok, misser]
    ];
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBe(32);
    expect(t?.recentMisses).toBe(1);
  });

  it('een overgeslagen week telt niet: alleen gelogde sessies', () => {
    const h = [...session(0, [[32, 5]]), ...session(70, [[32, 5]])]; // 10 weken ertussen
    expect(weights(single, h)).toEqual([30]);
  });

  it('een genegeerde verlaging begint met een schone teller', () => {
    const h = [
      ...session(0, [[32, 5]]),
      ...session(7, [[32, 5]]), // doel → 30, maar…
      ...session(14, [[32, 7]]), // …toch 32 gepakt en gehaald
    ];
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBe(32);
    expect(t?.recentMisses).toBe(0);
  });
});

describe('afwijkend gelogd gewicht', () => {
  const single = exercise({ setCount: 1 });

  it('progressie rekent met het echt gelogde gewicht, niet met het doel', () => {
    // Doel was 32 (na 30×11), maar er is 30 gelogd.
    const h = [...session(0, [[30, 11]]), ...session(7, [[30, 8]])];
    expect(weights(single, h)).toEqual([30]);
    // Zwaarder gepakt dan het doel en boven de range: verhoging vanaf het gelogde gewicht.
    expect(weights(single, [...session(0, [[30, 8]]), ...session(7, [[36, 11]])])).toEqual([38]);
  });

  it('een ander gelogd gewicht reset de misser-teller', () => {
    const h = [
      ...session(0, [[32, 5]]), // misser op 32
      ...session(7, [[30, 5]]), // misser, maar op een ánder gewicht
    ];
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBe(30); // niet 28
    expect(t?.recentMisses).toBe(1);
  });
});

describe('rep-range', () => {
  it('wijziging geldt pas vanaf de volgende sessie (oude sessies houden hun snapshot)', () => {
    // 30×11 gelogd onder 6–10 → verhoging. Daarna range naar 12–15 gezet.
    const config = exercise({ setCount: 1, defaultRange: { min: 12, max: 15 } });
    const [t] = nextTargets(config, session(0, [[30, 11]]));
    expect(t?.targetWeightKg).toBe(32); // en niet 30 met "misser" onder 12–15
    expect(t?.range).toEqual({ min: 12, max: 15 });
  });

  it('wijziging reset de misser-teller', () => {
    const before = exercise({ setCount: 1 });
    const h1 = session(0, [[32, 5]]); // misser onder 6–10
    expect(nextTargets(before, h1)[0]?.recentMisses).toBe(1);

    const after = exercise({ setCount: 1, defaultRange: { min: 7, max: 12 } });
    expect(nextTargets(after, h1)[0]?.recentMisses).toBe(0);

    // Volgende sessie onder de nieuwe range: weer een misser, maar het is de eerste.
    const h2 = [...h1, ...session(7, [[32, 6]], { range: { min: 7, max: 12 } })];
    const [t] = nextTargets(after, h2);
    expect(t?.targetWeightKg).toBe(32); // zonder reset zou dit 30 zijn
    expect(t?.recentMisses).toBe(1);
  });

  it('aparte range per set: S1 6–8, S2 8–12; S1 30×9 / S2 30×11 → 32 / 30', () => {
    const ranges = { 1: { min: 6, max: 8 }, 2: { min: 8, max: 12 } };
    const config = exercise({ sameRangeForAllSets: false, setRanges: ranges });
    const targets = nextTargets(
      config,
      session(
        0,
        [
          [30, 9],
          [30, 11],
        ],
        { range: ranges },
      ),
    );
    expect(targets.map((t) => t.targetWeightKg)).toEqual([32, 30]);
    expect(targets.map((t) => t.range)).toEqual([ranges[1], ranges[2]]);
  });

  it('toggle "zelfde range voor alle sets" aan → eigen ranges worden genegeerd', () => {
    const config = exercise({
      sameRangeForAllSets: true,
      setRanges: { 2: { min: 12, max: 15 } },
    });
    expect(nextTargets(config, []).map((t) => t.range)).toEqual([
      { min: 6, max: 10 },
      { min: 6, max: 10 },
    ]);
  });

  it('set zonder eigen range valt terug op de standaardrange', () => {
    const config = exercise({ sameRangeForAllSets: false, setRanges: { 2: { min: 8, max: 12 } } });
    expect(nextTargets(config, []).map((t) => t.range)).toEqual([
      { min: 6, max: 10 },
      { min: 8, max: 12 },
    ]);
  });
});

describe('sets en oefeningen staan los van elkaar', () => {
  it('geen cap: doel S2 mag hoger worden dan doel S1', () => {
    const h = [
      ...session(0, [
        [30, 7],
        [30, 11],
      ]),
      ...session(7, [
        [30, 7],
        [32, 12],
      ]),
    ];
    expect(weights(exercise(), h)).toEqual([30, 34]);
  });

  it('zelfde oefening in twee sjablonen → gedeelde progressie', () => {
    const h = [
      ...session(
        0,
        [
          [30, 11],
          [30, 8],
        ],
        { sessionPrefix: 'push-a' },
      ),
      ...session(
        3,
        [
          [32, 11],
          [30, 11],
        ],
        { sessionPrefix: 'upper-b' },
      ),
    ];
    expect(weights(exercise(), h)).toEqual([34, 32]);
  });

  it('sets van andere oefeningen tellen niet mee', () => {
    const h = [
      ...session(0, [
        [30, 8],
        [30, 8],
      ]),
      ...session(
        0,
        [
          [100, 12],
          [100, 3],
        ],
        { exerciseId: 'squat' },
      ),
    ];
    expect(weights(exercise(), h)).toEqual([30, 30]);
  });
});

describe('zonder historie en met fijne stappen', () => {
  it('geen historie, geen startgewicht → doel null', () => {
    const targets = nextTargets(exercise(), []);
    expect(targets.map((t) => t.targetWeightKg)).toEqual([null, null]);
    expect(targets.map((t) => t.reason)).toEqual(['no-history', 'no-history']);
  });

  it('geen historie, wel startgewicht → doel = startgewicht', () => {
    expect(weights(exercise({ startWeightKg: 40 }), [])).toEqual([40, 40]);
  });

  it('set die pas later is toegevoegd heeft nog geen doel', () => {
    expect(weights(exercise({ setCount: 2 }), session(0, [[30, 8]]))).toEqual([30, null]);
  });

  it('stap 1,25 kg geeft geen float-ruis', () => {
    const config = exercise({ setCount: 1, incrementKg: 1.25 });
    const h = [...session(0, [[30, 11]]), ...session(7, [[31.25, 11]])];
    expect(weights(config, h)).toEqual([32.5]);
  });

  it('gewicht wordt nooit negatief', () => {
    const config = exercise({ setCount: 1, incrementKg: 5 });
    expect(weights(config, [...session(0, [[2, 1]]), ...session(7, [[2, 1]])])).toEqual([0]);
  });
});

describe('sync: volgorde en dubbels maken niet uit', () => {
  const ranges = { 1: { min: 6, max: 8 }, 2: { min: 8, max: 12 } };
  const config = exercise({ sameRangeForAllSets: false, setRanges: ranges });
  const reps: (readonly [number, number])[][] = [
    [
      [30, 9],
      [30, 11],
    ],
    [
      [32, 5],
      [30, 13],
    ],
    [
      [32, 5],
      [32, 7],
    ],
    [
      [30, 8],
      [32, 7],
    ],
    [
      [30, 9],
      [30, 9],
    ],
    [
      [32, 6],
      [30, 12],
    ],
    [
      [32, 5],
      [30, 13],
    ],
    [
      [34, 5],
      [32, 8],
    ],
  ];
  const history = reps.flatMap((sets, i) => session(i * 4, sets, { range: ranges }));
  const expected = nextTargets(config, history);

  it('willekeurige volgorde → identiek resultaat', () => {
    for (let seed = 1; seed <= 50; seed++) {
      expect(nextTargets(config, shuffled(history, seed))).toEqual(expected);
    }
  });

  it('dubbele sync (zelfde id meerdere keren) → identiek resultaat', () => {
    const doubled = [...history, ...history, ...history.slice(3, 9)];
    expect(nextTargets(config, doubled)).toEqual(expected);
    for (let seed = 1; seed <= 20; seed++) {
      expect(nextTargets(config, shuffled(doubled, seed))).toEqual(expected);
    }
  });

  it('twee sessies op exact hetzelfde tijdstip → nog steeds deterministisch', () => {
    const single = exercise({ setCount: 1 });
    const a = session(0, [[32, 5]], { sessionPrefix: 'a' });
    const b = session(0, [[32, 11]], { sessionPrefix: 'b' });
    expect(nextTargets(single, [...a, ...b])).toEqual(nextTargets(single, [...b, ...a]));
  });

  it('bewerkte set: nieuwste updatedAt wint, ongeacht aankomstvolgorde', () => {
    const single = exercise({ setCount: 1 });
    const [original] = session(0, [[30, 8]]);
    if (!original) throw new Error('geen set');
    const edited: LoggedSet = { ...original, reps: 11, updatedAt: '2026-01-06T09:00:00.000Z' };
    expect(weights(single, [original, edited])).toEqual([32]);
    expect(weights(single, [edited, original])).toEqual([32]);
  });
});
