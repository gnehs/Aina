import type { StarterWords } from '../starters/words'

const travelName = 'Travel plans'
const pages = { overview: 'Trip overview', schedule: 'Daily schedule', data: 'Trip data', app: 'Today' }
const tables = { places: 'Places', bookings: 'Bookings', plan: 'Itinerary' }
const places = {
  kiyomizu: 'Kiyomizu-dera',
  inari: 'Fushimi Inari Taisha',
  arashiyama: 'Togetsukyo Bridge',
  nishiki: 'Nishiki Market',
  kinkakuji: 'Kinkaku-ji',
  nara: 'Nara Park',
  castle: 'Osaka Castle Park',
  dotonbori: 'Dotonbori',
}
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const starters: StarterWords = {
  days: {
    weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    short: (month, day, weekday) => `${weekday}, ${months[month - 1]} ${day}`,
    long: (year, month, day, weekday) => `${weekday}, ${months[month - 1]} ${day}, ${year}`,
  },
  travel: {
    name: travelName,
    pages,
    tables,
    columns: {
      places: { name: 'Name', city: 'City', kind: 'Type', wish: 'Priority', note: 'Notes' },
      bookings: {
        name: 'Name',
        kind: 'Type',
        date: 'Date',
        time: 'Time',
        status: 'Status',
        place: 'Place',
        cost: 'Cost (example)',
        note: 'Notes',
      },
      plan: { item: 'Activity', date: 'Date', time: 'Time', place: 'Place', done: 'Done', note: 'Notes' },
    },
    cities: { kyoto: 'Kyoto', osaka: 'Osaka', nara: 'Nara' },
    placeKinds: { temple: 'Landmark', walk: 'Walk', market: 'Market', night: 'Nightlife' },
    wishes: { must: 'Must see', maybe: 'If there’s time' },
    bookingKinds: { flight: 'Flight', stay: 'Lodging', food: 'Restaurant', transport: 'Transportation' },
    statuses: { confirmed: 'Confirmed', pending: 'To confirm', open: 'Not booked yet' },
    places,
    placeNotes: {
      kiyomizu: 'Quieter in the morning',
      inari: 'Thousands of torii gates. Wear comfortable shoes',
      arashiyama: 'Walk through the bamboo grove on the way',
      nishiki: 'Snack as you go',
      kinkakuji: 'A bit far from the center',
      nara: 'Watch your bag when you feed the deer',
      dotonbori: 'Go at night for photos of the neon signs',
    },
    bookings: {
      outbound: 'Flight out: Taipei to Osaka',
      inn: 'Inn near Kyoto Station',
      express: 'Express train from Kansai Airport to Kyoto',
      tofu: 'Tofu hot pot lunch in Arashiyama',
      dinner: 'Dinner in Dotonbori',
      homebound: 'Flight home: Osaka to Taipei',
    },
    bookingNotes: {
      outbound: 'For three, example price',
      inn: 'A made-up inn, four nights',
      tofu: 'Ann is booking this',
      homebound: 'For three, example price',
    },
    stops: {
      flyOut: 'Fly to Osaka',
      toKyoto: 'Train to Kyoto',
      luggage: 'Drop off bags',
      lunch: 'Lunch on Ninenzaka',
      bamboo: 'Arashiyama bamboo grove',
      tofu: 'Tofu hot pot lunch',
      souvenirs: 'Shop for souvenirs',
      toAirport: 'Head to the airport',
      flyHome: 'Fly home to Taipei',
    },
    stopNotes: {
      flyOut: 'Leave from Taipei, land around 12:30 Osaka time',
      luggage: 'See the booking confirmation for the check-in time',
      flyHome: 'Departure is in Osaka time',
    },
    sheet: {
      widths: { hours: 170, day: 150 },
      time: 'Time',
      day: (n, date) => `Day ${n}: ${date}`,
      expenses: 'Expenses (example)',
      item: 'Item',
      yen: 'Yen',
      booked: (kind) => `${kind} (booked)`,
      meals: 'Other meals',
      tickets: 'Tickets and extras',
      total: 'Total',
      each: 'Per person',
    },
    overview: (
      at,
    ) => `This is a sample trip. The people, the inn and the prices are made up. Change anything you like, or ask your agent to.

- Dates: ${at.first} to ${at.last}, ${at.days} days
- Travelers: Ann, Jay and Mei
- Staying at: an inn near Kyoto Station (made up)
- All times are local time in Japan

## Before you go

- [ ] Check that passports are still valid
- [ ] Book lunch in Arashiyama
- [ ] Look up Kiyomizu-dera’s opening hours for that day

## What’s in this project

- [Bookings calendar](${at.calendar}): which days the flights, inn and restaurants are booked for. It opens on the month you leave.
- [${pages.data}](${at.data}): three linked tables for places, bookings and the itinerary.
- [${pages.schedule}](${at.schedule}): a timetable with a column for each day, and the expenses below it.
- [${pages.app}](${at.app}): an app that lists the day’s plans, so you can check them off as you go. Open it and press “Publish” before you check anything off.

## The first day

1. ${at.leaving}: leave Taipei in the morning and reach Kyoto in the afternoon.
2. Drop off your bags, then have dinner at Nishiki Market.
`,
  },
  app: {
    whichToday: 'Today is the date where the device is, so in Japan it is the date in Japan',
    relation: 'A relation reads as “name (id)”',
    dayLabel:
      "new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date)",
    between: ', ',
    empty: 'No plans yet',
    emptyHint: 'Add dates and activities to the “Itinerary” table.',
    leavesIn: (days) => `Days until you leave: ${days}`,
    over: 'This trip is over',
    dayOfTrip: (n) => `Day ${n} of the trip`,
    notSaved: 'Couldn’t save. Try again',
    preview: 'This is a preview, so you can only look. Press “Publish” to start checking things off.',
    viewer: 'You can look, but you can’t check things off.',
    days: 'Dates',
    done: 'Done',
  },
  welcome: {
    name: 'Welcome to Aina',
    page: 'Get started',
    waiting:
      'Once the person who invited you adds you to a project, it appears under “Shared with me” on the left. While you wait, you can try the steps below.',
    tasks: [
      (trip) =>
        `Open “${trip}” in Aina. Add “Heian Shrine” to “${tables.places}” with Kyoto as the city, then put it in “${tables.plan}” on the afternoon of day two.`,
      (trip) => `Add a packing list to “${pages.overview}” in “${trip}”, for five days and four nights.`,
      (trip) =>
        `Look at “${tables.bookings}” in “${trip}”. Which ones aren’t confirmed yet? List what’s left to do at the end of “${pages.overview}”.`,
    ],
    more: {
      doc: '[Documents]: write plans and notes. Agents can embed databases and spreadsheets in them.',
      sheet: '[Spreadsheets]: lay out schedules and add up costs, with formulas.',
      database:
        '[Databases]: keep records that share the same fields, and view them as a table, calendar, timeline or gallery.',
      files:
        '[Files]: keep photos and files here. Excel, CSV and Word files can be imported as spreadsheets, databases or documents.',
      app: '[Apps]: ask your agent to write a small tool for you. Press “Publish” and it’s ready to use.',
      browser:
        'Browser: add a browser to a project to watch your agent use the web. You approve the actions that matter.',
      terminal: 'Terminal: add a terminal to a project, where you and your agent can run commands in isolation.',
      automation:
        '[Automation] and [Password manager]: call external URLs on a schedule or when a notification arrives. Agents never see saved passwords or keys.',
      invite: '[Invite family and friends]: create an invite link, then add them under “Sharing” in a project.',
      share:
        'Invite family and friends: add people under “Sharing” in a project. For someone without an account, ask an admin to invite them.',
    },
    lookAt: (overview) => `Open the [${pages.overview}](${overview}) to see what it changed.`,
    noTrip: (trip) => `If you don’t have “${trip}” yet, press “New project” and choose the “Travel” sample.`,
    doc: (say) =>
      `Connect your AI agent and have it do something you can see. It takes about five minutes.

Don’t have an agent, or want to look around first? Skip to the last section, and come back anytime.

## 1. Connect your agent

Copy this and paste it to your agent, such as Claude Code or Codex. The agent has to support OAuth for MCP, or be able to run commands.

${say.prompt}

If this Aina’s address has changed since, use the text on the [“Agents” page in Settings](/agents) instead.

Here’s what happens next:

1. The agent asks you to open a confirmation page in Aina. Some agents open it for you.
2. If the page shows a code, check that it matches the one your agent gave you. If there’s no code, check that the site under “After you allow it, you go back to” is the agent’s. Then press “Connect”. The agent can change all your projects, except private ones. To give it only a few, choose “Only some projects” first.
3. When the agent says it’s connected, come back here for the next step.

For a project that agents shouldn’t change or see, open “Sharing” in it and set “All agents” to “Read-only” or “Private”.

## 2. Give it something to do

Pick one and paste it to your agent:

${say.tasks}

${say.next}

## 3. See what it changed, and undo what you don’t like

Open “${say.trip}”, press “⋯” at the top right and choose “History”. Each change says who made it and why. If you don’t want one, press “Undo” on it.

## 4. What else you can do

${say.more}
`,
  },
}
