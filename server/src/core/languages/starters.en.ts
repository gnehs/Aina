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
    between: ', ',
    empty: 'No plans yet',
    emptyHint: 'Add dates and activities to the “Itinerary” table.',
    freeDay: 'Nothing planned for this day',
    leavesIn: (days) => `Days until you leave: ${days}`,
    over: 'This trip is over',
    dayOfTrip: (n) => `Day ${n} of the trip`,
    notSaved: 'Couldn’t save. Try again',
    preview: 'This is a preview, so you can only look. Press “Publish” to start checking things off.',
    viewer: 'You can look, but you can’t check things off.',
    days: 'Dates',
    done: 'Done',
  },
  food: {
    name: 'Taiwan food map',
    pages: { app: 'Food map', data: 'Award list', about: 'How to use it' },
    tables: { stores: 'Shops', awards: 'Awards' },
    columns: {
      stores: {
        name: 'Name',
        city: 'City',
        address: 'Address',
        phone: 'Phone',
        cuisine: 'Cuisine',
        lat: 'Latitude',
        lng: 'Longitude',
        located: 'Located by',
        otherNames: 'Other names',
        note: 'Notes',
        demo: 'Demo (made up)',
      },
      awards: {
        name: 'Listed as',
        store: 'Shop',
        prize: 'Award',
        year: 'Year',
        count: 'Wins',
        dishes: 'Winning dishes',
        source: 'Source',
        fresh: 'New this year',
      },
    },
    prizes: { plate: 'Wok Award', sweet: 'Sugar Award', bib: 'Alley Pick' },
    /** A shop's address, as far as a made-up one goes. */
    address: '{district}, {city}',
    methods: { official: 'Official map', address: 'From the address', open: 'Open data', missing: 'Not found yet' },
    cities: {
      taipei: 'Taipei',
      newTaipei: 'New Taipei',
      taoyuan: 'Taoyuan',
      taichung: 'Taichung',
      tainan: 'Tainan',
      kaohsiung: 'Kaohsiung',
      keelung: 'Keelung',
      hsinchuCity: 'Hsinchu City',
      hsinchuCounty: 'Hsinchu County',
      miaoli: 'Miaoli',
      changhua: 'Changhua',
      nantou: 'Nantou',
      yunlin: 'Yunlin',
      chiayiCity: 'Chiayi City',
      chiayiCounty: 'Chiayi County',
      pingtung: 'Pingtung',
      yilan: 'Yilan',
      hualien: 'Hualien',
      taitung: 'Taitung',
      penghu: 'Penghu',
      kinmen: 'Kinmen',
      lienchiang: 'Lienchiang (Matsu)',
      online: 'Online only',
    },
    doc: (
      at,
    ) => `**Every place and award here is made up**, for you to play with. Real award lists can’t be included in Aina because of how their data is licensed. If you want a real one, ask your AI agent to find it and add it to this project.

## Put a real list in

Fill in the “List I want” line, then paste the whole block to your AI agent:

\`\`\`text
Replace the demo data in the Aina project “${at.names.project}” with a real list of award-winning places to eat.
List I want: (write it here)

1. Find where the list comes from first. Before reading any website, check that it allows automated reading. If it doesn’t, stop and tell me, and use files I give you or text I paste.
2. Delete the demo rows in “${at.names.stores}” and “${at.names.awards}”.
3. “${at.names.stores}”, one row for each place: ${at.stores.name}, ${at.stores.city}, ${at.stores.address}, ${at.stores.phone} (only the business’s public landline), ${at.stores.cuisine}, ${at.stores.lat}, ${at.stores.lng}, ${at.stores.located} (how you found the coordinates), ${at.stores.otherNames}, ${at.stores.note}. Leave “${at.stores.demo}” unticked.
4. Look up coordinates from the address in open map data. If you can’t find them, leave them empty. Don’t guess.
5. “${at.names.awards}”, one row for each award: ${at.awards.name}, ${at.awards.store} (choose the place), ${at.awards.prize}, ${at.awards.year}, ${at.awards.count}, ${at.awards.dishes} (separated by commas), ${at.awards.source} (always the address of the page you found it on), ${at.awards.fresh}.
6. Add the award names and years of the list as new choices.
7. The cover of the app “${at.names.app}” (aina.json and cover.html) still names the demo awards. Change that too.
8. When you’re done, tell me how many places you added and what you couldn’t find.
\`\`\`

## How to play

Open the [Food map](${at.app}).

- On the map, a red square is the Wok Award and a yellow circle is the Sugar Award, with the number of wins. A blue diamond is an Alley Pick.
- Filter by award, year, city and number of wins, or search names, dishes and addresses.
- Press a place to see its awards and winning dishes year by year.

## The first time takes a while

The first time you open it, the packages the screen needs and the map of all Taiwan (about 250 MB) are downloaded, so the computer Aina runs on has to be online. After that it’s quick.

## To share it

Only you can open it for now. Open the app, press “Publish”, then decide who may see it.

## Add a place yourself

Open the [Award list](${at.data}). Add a row to “Shops” with a name, city, latitude and longitude, then add a row to “Awards”, choose that place under “Shop”, and choose an award and a year. The map only shows places with an award. The app updates by itself once you save.

## Map

Map data © OpenStreetMap contributors (ODbL).
`,
    /** The made-up shops (food-data.ts), and what they cook. */
    shops: {
      s1: 'Dozing Stone Lion Diner',
      s2: 'Three Cats Measured Dessert Shop',
      s3: 'Slowpoke Snail Noodles',
      s4: 'The Backwards Rice Cake Stall',
      s5: 'Rain Boots Teahouse',
      s6: 'Half Pencil Sushi',
      s7: 'Paper Plane Bistro',
      s8: 'Radish Meeting Greens',
      s9: 'The Unsigned Noodle Stall at the End of the Lane Where Grandma Won’t Let You Leave Hungry',
      s10: 'Mr Left Foot Pasta',
      s11: 'Broken Alarm Bakery',
      s12: 'Cloud Ladder Seven Dumplings',
      s13: 'Late Penguin Ice Parlour',
      s14: 'No Ghosts Stir-fry',
      s15: 'Twin Shoulder-pole Noodles',
      s16: 'Ebb Tide Stove Seafood',
      s17: 'Before Daybreak Soy Milk',
      s18: 'Crooked Horn Bread Kiln',
      s19: 'The Pilot’s Spatula',
      s20: 'Loud Voice Hakka Kitchen',
      s21: 'Spinning Top Tofu Shop',
      s22: 'Sneezing Sea Fog Eatery',
      s23: 'Hat in the Wind Diner',
      s24: 'Under the Noodle Tree Ice',
      s25: 'Bamboo Copter Ramen',
      s26: 'Sunbathing Leopard Cat Tea and Rice',
      s27: 'Thirteenth Step Dining Room',
      s28: 'Sun Working Late Pastry',
      s29: 'Snoring Whale Restaurant',
      s30: 'Mr Papaya Juice Stop',
      s31: 'Grandpa’s Singing Griddle',
      s32: 'Three and a Half Minutes Trattoria',
      s33: 'Cobblestone Crab Snacks',
      s34: 'Moon on a Shoulder Pole Rice',
      s35: 'Waking Mist Greens',
      s36: 'Lost Coffee Bean Noodles',
      s37: 'Fountain Duck Rice Hall',
      s38: 'Pineapple Field Scarecrow Bakery',
      s39: 'Yawning Sky Milkfish',
      s40: 'Under the Clothesline Fruit Ice',
      s41: 'Red Tile Banquet',
      s42: 'Frog by the Well Cold Drinks',
      s43: 'Leaf Stamp Sushi',
      s44: 'Late Sunset Seafood',
      s45: 'Salt Hill Tofu Pudding',
      s46: 'Sugar Train Goose',
      s47: 'Anchor and Spoon',
      s48: 'Swimming Marlin Ice',
      s49: 'Tortoise and Hare Buns',
      s50: 'The Fifth Pocket',
      s51: 'Napping Phoenix Noodles',
      s52: 'Palm Shadow Table',
      s53: 'Hot or Cold Muddle Ice',
      s54: 'Frog Choir in the Scallion Field',
      s55: 'Blooming Umbrella Sweets',
      s56: 'Skipping Flying Fish Kitchen',
      s57: 'Rice Wave Train Noodles',
      s58: 'Lost Balloon Table',
      s59: 'Too Windy Urchin Diner',
      s60: 'Sleepy Wind Lion Fritters',
      s61: 'Blue Tears Supper Boat',
      s62: 'Biscuit Works in a Cardboard Box',
      s63: 'The Kitchen That Moves Every Week',
      s64: 'Wandering Moon Food Truck',
    },
    dishes: {
      braised: 'Moonlight braised pork rice',
      duck: 'Drowsy smoked duck',
      beefNoodle: 'Midnight beef noodles',
      scallion: 'Cloud scallion pancake',
      oyster: 'High-tide oyster omelette',
      dumpling: 'Plump ingot dumplings',
      soupDumpling: 'Splashy soup dumplings',
      riceBall: 'Fist-sized rice ball',
      radish: 'Grandma’s turnip cake',
      stinky: 'Downwind stinky tofu',
      chicken: 'Siesta poached chicken',
      goose: 'Honking smoked goose',
      ribs: 'Garlic-blast ribs',
      eel: 'Wandering eel thick soup',
      milkfish: 'Dawn milkfish congee',
      squid: 'Night-catch squid rice noodles',
      clam: 'Dancing clam soup',
      crab: 'Sideways crab rice',
      fish: 'Salt-grilled comeback fish',
      shrimp: 'Curly pineapple shrimp',
      bamboo: 'After-rain bamboo rib soup',
      rice: 'Hakka salt pork rice',
      rolls: 'Rolled sweet potato leaves',
      millet: 'Millet sausage',
      mushroom: 'Umbrella grilled mushrooms',
      sushi: 'Lazy nigiri',
      ramen: 'Morning-mist bonito ramen',
      tempura: 'Chirping tempura',
      duckFr: 'Slow-fire duck confit',
      soupFr: 'Sunset pumpkin soup',
      pasta: 'Knotted fresh pasta',
      risotto: 'Off-beat risotto',
      taroBall: 'Tumbling taro balls',
      shaved: 'Avalanche brown sugar ice',
      mango: 'Afternoon mango ice',
      tofuPudding: 'Hiccup tofu pudding',
      pineapple: 'Lopsided pineapple cake',
      sunCake: 'Crumbly sun cake',
      cheesecake: 'Half-moon soft cheesecake',
      bread: 'Yawning pineapple bun',
      tart: 'Tiptoe lemon tart',
      tea: 'Mountain-mist tea',
      plum: 'Pucker plum juice',
      soyMilk: 'Smoky soy milk',
      papaya: 'Giggling papaya milk',
    },
    districts: {
      daan: 'Da’an',
      datong: 'Datong',
      zhongshan: 'Zhongshan',
      wanhua: 'Wanhua',
      xinyi: 'Xinyi',
      songshan: 'Songshan',
      zhongzheng: 'Zhongzheng',
      shilin: 'Shilin',
      banqiao: 'Banqiao',
      tamsui: 'Tamsui',
      yonghe: 'Yonghe',
      sanxia: 'Sanxia',
      taoyuanD: 'Taoyuan District',
      zhongli: 'Zhongli',
      daxi: 'Daxi',
      renai: 'Ren’ai',
      eastHc: 'East District',
      northHc: 'North District',
      zhubei: 'Zhubei',
      miaoliC: 'Miaoli City',
      westTc: 'West District',
      xitun: 'Xitun',
      nantun: 'Nantun',
      fengyuan: 'Fengyuan',
      lukang: 'Lukang',
      changhuaC: 'Changhua City',
      puli: 'Puli',
      douliu: 'Douliu',
      westCy: 'West District',
      minxiong: 'Minxiong',
      westCentral: 'West Central',
      eastTn: 'East District',
      anping: 'Anping',
      xinying: 'Xinying',
      yancheng: 'Yancheng',
      zuoying: 'Zuoying',
      lingya: 'Lingya',
      fengshan: 'Fengshan',
      pingtungC: 'Pingtung City',
      chaozhou: 'Chaozhou',
      yilanC: 'Yilan City',
      luodong: 'Luodong',
      hualienC: 'Hualien City',
      yuli: 'Yuli',
      taitungC: 'Taitung City',
      magong: 'Magong',
      jincheng: 'Jincheng',
      nangan: 'Nangan',
    },
    cuisines: {
      taiwanese: 'Taiwanese',
      noodle: 'Noodles',
      snack: 'Street food',
      japanese: 'Japanese',
      chinese: 'Chinese',
      french: 'French',
      italian: 'Italian',
      dessert: 'Desserts',
      ice: 'Shaved ice',
      bakery: 'Bakery',
      drinks: 'Drinks',
      hakka: 'Hakka',
      seafood: 'Seafood',
      indigenous: 'Indigenous',
      vegetarian: 'Vegetarian',
    },
    cover: {
      line: 'Award winners on one map',
      title: 'Taiwan',
      subtitle: 'food map',
      dishes: 'Winning dishes',
    },
    app: {
      dishSep: ', ',
      demoAll: 'Demo data: every place and award is made up',
      demoSome: 'Made-up demo places here: {n}',
      lang: 'en',
      mapLang: 'en',
      title: 'Taiwan food map',
      clear: 'Clear filters',
      searchLabel: 'Search names, dishes, cuisine or address',
      searchHint: 'Name, dish, cuisine or address',
      prizeLabel: 'Award',
      all: 'All',
      plate: 'Wok Award',
      sweet: 'Sugar Award',
      bib: 'Alley Pick',
      plateTab: 'Wok',
      sweetTab: 'Sugar',
      bibTab: 'Alley',
      plateUnit: 'wok',
      sweetUnit: 'sugar',
      bibUnit: 'Alley',
      bibMark: 'A',
      yearLabel: 'Year',
      cityLabel: 'City',
      allCities: 'All cities',
      cityCount: '{city} ({n})',
      onlyNew: 'New this year only',
      countLabel: 'Wins in one year',
      anyCount: 'Any wins',
      atLeast: '{n} or more',
      shops: 'Places: {n}',
      onlyView: 'Only in view',
      byName: 'By name',
      byNameAfterWins: 'Other award winners first, then by name',
      byWinsThenBib: 'Most wins first, Alley Pick only last',
      byWins: 'Most wins first',
      stale: 'The list wasn’t updated',
      unread: 'Couldn’t read the list',
      reload: 'Reload',
      nothing: 'Nothing matches',
      empty: 'There are no places in the list yet',
      tryOther: 'Try another year, city or word.',
      list: 'Award-winning places',
      nowhere: 'No fixed location',
      unplaced: '{place}, location to come',
      fresh: 'New',
      mapUnread: 'Couldn’t read the map. Reload the page',
      mapPreparing: 'Preparing the map',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      mapLabel: 'Map of award-winning places',
      listOf: 'The {year} {prize} list',
      seeList: 'See the list',
      shop: 'Place',
      back: 'Back to list',
      before: 'Previous',
      after: 'Next',
      google: 'Find on Google Maps',
      address: 'Address',
      onlineOnly: 'Sold online, no shop',
      unknown: 'Not found yet',
      otherNames: 'Other names',
      note: 'Notes',
      wins: 'Awards by year',
      winsAndListed: 'Awards and picks',
      listed: 'Years picked',
    },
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
