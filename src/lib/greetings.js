/**
 * Researched Claude-accurate dynamic greeting engine for Klod.
 *
 * Models how claude.ai rotates greetings:
 *   1. Time-of-day buckets (Early Morning, Morning, Midday, Afternoon, Evening, Late Night)
 *   2. Anytime signature brainstorming & cozy phrases ("Let's noodle", "Coffee and Klod time",
 *      "Back at it", "What's on your mind?") mixed into active daytime/evening rotation
 *   3. Beverage/region flavor (coffee / tea / cuppa / all)
 *   4. Day-of-week & weekend cues + optional first-name personalization
 *   5. Anti-repeat memory so consecutive "+ New" clicks cycle naturally
 */

function fillName(namedTpl, plainTpl, firstName, personalize) {
  const clean = (firstName || '').trim().split(/\s+/)[0];
  if (personalize && clean) {
    return namedTpl.replace('{name}', clean);
  }
  return plainTpl;
}

export function buildGreetingPool({
  firstName = '',
  personalizeGreeting = false,
  greetingStyle = 'claude', // 'claude' | 'time' | 'minimal'
  beverageStyle = 'coffee', // 'coffee' | 'tea' | 'all'
  now = new Date(),
} = {}) {
  if (greetingStyle === 'minimal') {
    return [fillName('How can I help you today, {name}?', 'How can I help you today?', firstName, personalizeGreeting)];
  }

  const hour = now.getHours();
  const day = now.getDay(); // 0=Sun, 1=Mon, 5=Fri, 6=Sat
  const isWeekend = day === 0 || day === 6;

  // Classic time-of-day only mode
  if (greetingStyle === 'time') {
    if (hour >= 5 && hour < 12) {
      return [fillName('Good morning, {name}', 'Good morning', firstName, personalizeGreeting)];
    }
    if (hour >= 12 && hour < 17) {
      return [fillName('Good afternoon, {name}', 'Good afternoon', firstName, personalizeGreeting)];
    }
    if (hour >= 17 && hour < 22) {
      return [fillName('Good evening, {name}', 'Good evening', firstName, personalizeGreeting)];
    }
    return [fillName('Good evening, {name}', 'Good evening', firstName, personalizeGreeting)];
  }

  const drinkGreetings = [];
  if (beverageStyle === 'coffee' || beverageStyle === 'all') {
    drinkGreetings.push('Coffee and Klod time');
    drinkGreetings.push(fillName('Coffee and Klod time, {name}?', 'Coffee and Klod time?', firstName, personalizeGreeting));
  }
  if (beverageStyle === 'tea' || beverageStyle === 'all') {
    drinkGreetings.push('Cuppa and Klod?');
    drinkGreetings.push('Tea and Klod time');
  }

  // Signature all-day casual prompts observed on claude.ai (including 2:38 PM "Let's noodle")
  const signatureAnytime = [
    "Let's noodle",
    fillName('Back at it, {name}', 'Back at it', firstName, personalizeGreeting),
    "What's on your mind?",
  ];

  // 05:00 – 08:59 Early morning
  if (hour >= 5 && hour < 9) {
    return [
      ...drinkGreetings,
      fillName('Good morning, {name}', 'Good morning', firstName, personalizeGreeting),
      fillName('Up early today, {name}?', 'Up early today?', firstName, personalizeGreeting),
      "Let's noodle",
      'Fresh start today',
    ];
  }

  // 09:00 – 11:59 Morning
  if (hour >= 9 && hour < 12) {
    const pool = [
      ...drinkGreetings,
      fillName('Good morning, {name}', 'Good morning', firstName, personalizeGreeting),
      "Let's noodle",
      fillName('Back at it, {name}', 'Back at it', firstName, personalizeGreeting),
      'Morning brainstorm?',
    ];
    if (day === 1) pool.push('Happy Monday');
    if (isWeekend) pool.push('Slow weekend morning');
    return pool;
  }

  // 12:00 – 17:59 Midday & Afternoon (matches screenshot at 14:38 showing "Let's noodle")
  if (hour >= 12 && hour < 18) {
    const pool = [
      "Let's noodle",
      ...drinkGreetings,
      fillName('Good afternoon, {name}', 'Good afternoon', firstName, personalizeGreeting),
      ...signatureAnytime,
      'Afternoon deep dive?',
    ];
    if (day === 5) pool.push('Wrapping up the week?');
    if (isWeekend) pool.push('Weekend project hours');
    return Array.from(new Set(pool));
  }

  // 18:00 – 21:59 Evening
  if (hour >= 18 && hour < 22) {
    return Array.from(
      new Set([
        fillName('Good evening, {name}', 'Good evening', firstName, personalizeGreeting),
        "Let's noodle",
        ...drinkGreetings,
        'Evening tinkering?',
        'Side-project hours',
        fillName('Back at it, {name}', 'Back at it', firstName, personalizeGreeting),
      ])
    );
  }

  // 22:00 – 04:59 Late Night
  return Array.from(
    new Set([
      'Moonlit chat?',
      fillName('Hello, night owl', 'Hello, night owl', firstName, personalizeGreeting),
      'Burning the midnight oil?',
      "Let's noodle",
      'Late-night thoughts?',
      fillName('Good evening, {name}', 'Good evening', firstName, personalizeGreeting),
    ])
  );
}

export function pickNextGreeting(options, previousGreeting = '') {
  const pool = buildGreetingPool(options);
  if (pool.length === 0) return 'How can I help you today?';
  if (pool.length === 1) return pool[0];
  const filtered = pool.filter((g) => g !== previousGreeting);
  const candidates = filtered.length > 0 ? filtered : pool;
  return candidates[Math.floor(Math.random() * candidates.length)];
}
