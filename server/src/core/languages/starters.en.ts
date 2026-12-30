import type { StarterWords } from '../starters/words'

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const starters: StarterWords = {
  days: {
    weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    short: (month, day, weekday) => `${weekday}, ${months[month - 1]} ${day}`,
    long: (year, month, day, weekday) => `${weekday}, ${months[month - 1]} ${day}, ${year}`,
  },
  travel: {
    name: 'Hokkaido trip',
    pages: {
      overview: 'Trip overview',
      app: '{month} Hokkaido',
      data: 'Trip data',
      ideas: 'Ideas for the free slot',
    },
    tables: {
      plan: 'Itinerary',
      days: 'Days',
      stays: 'Hotels',
      passes: 'Rail pass',
      prep: 'To prepare',
      places: 'Places',
      costs: 'Costs',
    },
    columns: {
      plan: {
        name: 'Name',
        date: 'Date',
        time: 'Time',
        order: 'Order',
        kind: 'Type',
        area: 'Area',
        status: 'Status',
        train: 'Service',
        from: 'From',
        to: 'To',
        dep: 'Departs',
        arr: 'Arrives',
        seat: 'Seat',
        seatKind: 'Seat type',
        note: 'Details',
        map: 'Map',
      },
      days: { title: 'Title', date: 'Date', note: 'Notes' },
      stays: {
        name: 'Hotel',
        city: 'City',
        checkIn: 'Check-in',
        checkOut: 'Check-out',
        inTime: 'Check-in from',
        outTime: 'Check-out by',
        room: 'Room',
        site: 'Booking site',
        code: 'Booking number',
        price: 'Price',
        paid: 'Payment',
        breakfast: 'Breakfast',
        cancel: 'Cancellation',
        note: 'Notes',
        map: 'Map',
      },
      passes: {
        name: 'Name',
        start: 'From',
        end: 'Until',
        code: 'Reservation number',
        count: 'Passes',
        price: 'Price',
        collect: 'Pick up',
        bring: 'Bring',
        covers: 'Covers',
        excludes: 'Not covered',
        note: 'Notes',
      },
      prep: { task: 'Task', due: 'Due', done: 'Done', note: 'Details' },
      places: { name: 'Name', aliases: 'Also written as', lat: 'Latitude', lon: 'Longitude', source: 'Position from' },
      costs: { item: 'Item', yen: 'Yen', note: 'Notes' },
    },
    kinds: { flight: 'Flight', rail: 'JR train', sight: 'Activity', food: 'Meal' },
    statuses: { booked: 'Booked', plan: 'Planned', open: 'To confirm' },
    seatKinds: { free: 'Non-reserved', luggage: 'Oversized baggage seat', reserved: 'Reserved seat' },
    places: {
      chitose: 'New Chitose Airport',
      sapporo: 'Sapporo',
      odori: 'Odori Park',
      susukino: 'Susukino',
      tower: 'Sapporo TV Tower',
      market: 'Nijo Market',
      otaru: 'Otaru',
      canal: 'Otaru Canal',
      musicBox: 'Otaru Music Box Museum',
      asahikawa: 'Asahikawa',
      zoo: 'Asahiyama Zoo',
      biei: 'Biei',
      bluePond: 'Shirogane Blue Pond',
      shikisai: 'Shikisai-no-oka',
      tomita: 'Farm Tomita',
      furano: 'Furano',
    },
    taoyuan: 'Taipei Taoyuan TPE',
    areas: {
      taoyuanAirport: 'Taiwan Taoyuan International Airport',
      newChitose: 'New Chitose',
      susukinoArea: 'Susukino, Sapporo',
      nearAsahikawa: 'Near Asahikawa Station',
      nakafurano: 'Nakafurano',
      taoyuan: 'Taoyuan',
    },
    trains: {
      dm101: 'DM101',
      dm102: 'DM102',
      airport901: 'Rapid Airport 901',
      airport906: 'Rapid Airport 906',
      airportLine: 'Rapid Airport',
      furanoLine: 'Furano Line',
      lilac: 'Ltd. Exp. Lilac 907',
      kamui: 'Ltd. Exp. Kamui 910',
    },
    stops: {
      early: 'Get to the airport early',
      flyOut: 'DM101 to New Chitose',
      airportIn: 'Rapid Airport',
      odori: 'Stroll in Odori Park',
      soupCurry: 'Dinner: soup curry',
      toOtaru: 'Sapporo to Otaru',
      canal: 'Otaru Canal',
      musicBox: 'Otaru Music Box Museum',
      sushi: 'Lunch: sushi',
      fromOtaru: 'Otaru back to Sapporo',
      tower: 'Night view from the TV Tower',
      toAsahikawa: 'Sapporo to Asahikawa',
      zoo: 'Asahiyama Zoo',
      ramen: 'Dinner: Asahikawa shoyu ramen',
      toBiei: 'Asahikawa to Biei',
      bluePond: 'Blue Pond',
      shikisai: 'Shikisai-no-oka',
      tomita: 'Farm Tomita',
      fromFurano: 'Furano back to Asahikawa',
      toSapporo: 'Asahikawa back to Sapporo',
      free: 'Afternoon in Sapporo',
      seafood: 'Breakfast: seafood bowl at Nijo Market',
      airportOut: 'Sapporo to New Chitose',
      flyHome: 'DM102 back to Taoyuan',
    },
    stopNotes: {
      early: 'Terminal 1',
      flyOut: 'A sample flight, not a real one',
      airportIn: 'Straight to the hotel with the bags',
      odori: 'Head out after dropping the bags',
      toOtaru: 'Sit on the right to see the sea',
      musicBox: 'A slow walk along Sakaimachi Street',
      sushi: 'No restaurant chosen yet',
      toAsahikawa: 'Changing hotels, with the bags',
      zoo: 'Penguins and polar bears first',
      bluePond: 'The light is better in the morning',
      shikisai: 'Lunch inside the gardens',
      tomita: 'Lavender fields and melon',
      free: 'Hokkaido University or Shiroi Koibito Park, one of the two.',
      flyHome: 'A sample flight, not a real one',
    },
    dayTitles: {
      d0: 'Arriving in Sapporo',
      d1: 'Otaru',
      d2: 'Asahikawa',
      d3: 'Biei and Furano',
      d4: 'Back to Sapporo',
      d5: 'Home',
    },
    dayNotes: {
      d0: 'Just a stroll and dinner today, then an early night',
      d2: 'Changing hotels, so the bags come along',
      d3: 'Outdoors all day, so bring sunscreen',
    },
    hotels: {
      north: {
        name: 'North Breeze Hotel (sample)',
        short: 'North Breeze Hotel',
        room: 'Twin, non-smoking',
        breakfast: 'Breakfast included',
        cancel: 'Free until 3 days before check-in',
      },
      hill: {
        name: 'Hill Town Inn (sample)',
        short: 'Hill Town Inn',
        room: 'Twin, non-smoking',
        breakfast: 'No breakfast',
        cancel: 'Non-refundable',
      },
      lavender: {
        name: 'Lavender Lodge (sample)',
        short: 'Lavender Lodge',
        room: 'Double, non-smoking',
        breakfast: 'Breakfast included',
        cancel: 'Free until 1 day before check-in',
      },
    },
    bookingSite: 'Sample Booking',
    paid: { later: 'Pay at the hotel', done: 'Paid' },
    hotelNote: 'The hotel is made up',
    madeUp: 'Made up',
    pass: {
      name: 'Hokkaido 5-day pass (sample)',
      collect: 'Service desk at New Chitose Airport station',
      bring: 'Passport',
      covers: 'The JR trains in this sample trip',
      excludes: 'Subway and buses',
      note: 'The pass, its price and its rules are made up',
    },
    prep: {
      passport: 'Check passport expiry',
      insurance: 'Buy travel insurance',
      sushi: 'Book the sushi restaurant for {sushi}',
      sim: 'Buy a SIM card',
      afternoon: 'Pick a place for the afternoon of {open}',
    },
    prepNotes: {
      passport: 'At least six months left',
      sushi: 'Otaru, 1 pm, two people',
      afternoon: 'Hokkaido University or Shiroi Koibito Park',
    },
    costs: {
      meals: 'Meals',
      tickets: 'Tickets and spending money',
      estimate: 'Estimate',
    },
    overview: (
      at,
    ) => `This is a sample trip: two people going to Hokkaido for the lavender. The hotels, seats, rail pass and prices are made up, and DM101 and DM102 are not real flights. Change anything, or ask your agent to.

- Dates: ${at.first} to ${at.last}, five nights
- All times are local

## What’s in this project

- [${at.title}](${at.app}): where to go today, the map, tickets, hotels and what to prepare. Press “Publish” in it to tick off what’s prepared.
- [Trip data](${at.data}): seven tables for the itinerary, days, hotels, rail pass, preparation, places and costs. The app reads the first six, so it changes with them. “Costs” lists one expense per row and adds up hotels, the rail pass, meals and tickets under the table. Flights are not included.
- [Ideas for the free slot](${at.ideas}): what to do on the afternoon that is still open.

## The map

The map takes a moment the first time: the computer Aina runs on has to be online to download the area. Map data © OpenStreetMap contributors (ODbL).
`,
    ideas: (day) => `Ideas for this sample trip. Check opening hours yourself before you go.

## ${day} Afternoon in Sapporo

### Hokkaido University

- A big campus for a walk, with a university museum
- Walkable from Sapporo Station, so there’s no transport to arrange

### Shiroi Koibito Park

- See the cookie factory and pick up souvenirs
- It’s a subway ride away, so leave half a day
`,
    app: {
      area: 'Hokkaido',
      tabs: { day: 'Days', map: 'Map', tickets: 'Tickets', stay: 'Hotels', prep: 'Prepare' },
      weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      shortDate: '{m}/{d}',
      longDate: '{w}, {m}/{d}',
      onWeekday: '{w}',
      minutes: '{m} min',
      hours: '{h} h',
      hoursMinutes: '{h} h {m} min',
      comma: ', ',
      stop: '. ',
      list: ', ',
      seatSep: ' & ',
      car: 'Car {car}, {seats}',
      carName: 'Car {car}',
      station: '{name} Station',
      airport: ' Airport',
      stationWords: ['Airport', 'Station'],
      taiwan: ['TPE', 'Taipei', 'Taoyuan'],
      today: 'Today',
      thisDay: 'This day',
      dayLine: '{date}, day {n}',
      pinned: 'Pretend time: {time} (Japan)',
      emptyTrip: 'The trip database is still empty',
      demo: 'A sample trip: flights, seats, hotels and prices are made up',
      bigger: 'Larger map',
      everyDay: 'Every day',
      dates: 'Date',
      work: 'To deal with',
      restUnplanned: 'The rest isn’t planned yet',
      unplanned: 'Nothing planned yet',
      showPast: 'Show {n} already over',
      hidePast: 'Hide {n} already over',
      timeline: 'Itinerary',
      night: 'Tonight’s stay',
      tripDone: 'That’s the trip',
      backTo: 'Back to {name}',
      leavesIn: 'Days until departure: {n}',
      riding: 'On board, {time} to go',
      upNext: 'Next, in {time}',
      startsHere: 'The day starts here',
      arrivesAt: '{time} at {place}',
      nextRide: 'Next booked ride',
      about: 'About {time}',
      booked: 'Booked',
      taiwanTime: 'Taiwan time',
      japanTime: 'Japan time',
      zones: 'Departs in {from}, arrives in {to}',
      placeCount: 'Places: {n}',
      onlyRides: 'Travel only',
      noPlaces: 'No places yet',
      departs: '{train} departs',
      arrives: 'Arrive {time}',
      comesFrom: 'From {from}',
      sleepHere: 'Staying here tonight',
      hotelMark: 'H',
      missing: 'Not on the map yet: {names}. Add coordinates to the “Places” table in “Trip data” and they appear.',
      wholeTrip: 'Whole trip',
      thisDayPlan: 'See this day’s plan',
      thisDayPlaces: 'Places on this day',
      noneThisDay: 'No places on this day yet.',
      google: 'Google Maps',
      seeOnGoogle: 'See {name} on Google Maps',
      openMap: 'Open map',
      findTrains: 'Find trains',
      seat: 'Seat',
      booking: 'Booking',
      carLabel: 'Car',
      copy: 'Copy {label}',
      copied: 'Copied: {label}',
      copyFailed: 'Could not copy. Press and hold the number to select it',
      seeIdeas: 'See what you could do',
      seeEvents: 'See what’s on this day',
      ideasTitle: '{date} {title}: ideas',
      ideasBy: 'Suggestions your agent put together. Nothing is decided.',
      checkOut: 'Check-out',
      until: 'By {time}',
      from: 'From {time}',
      checkInTonight: 'Check in tonight, from {time}',
      orderNo: 'Booking number',
      leftToDo: 'Things left to do: {n}',
      doFirst: 'First: {task}',
      doFirstBy: 'First, by {date}: {task}',
      leaveBy: 'Check out by {time}',
      leaveToday: 'Check out today',
      lateCount: 'Overdue: {n}',
      toDoCount: 'To do: {n}',
      lateAmong: ', overdue: {n}',
      besides: 'Also: {what}',
      andStill: 'Also: {what}',
      doToday: 'Due today',
      doBeforeDay: 'Due by this day',
      expired: 'Overdue since {date}',
      around: 'The days around',
      ridden: 'Already taken',
      noTickets: 'No tickets booked yet',
      sheetCount: '× {n}',
      range: '{a} to {b}',
      passCode: 'Reservation number',
      passMore: 'Pick-up and coverage',
      noStays: 'No hotels booked yet',
      tonight: 'check in tonight',
      leavingToday: 'check out today',
      hereNow: 'staying now',
      nights: 'nights: {n}',
      checkInOn: 'Check-in ({w})',
      checkOutOn: 'Check-out ({w})',
      siteOrder: '{site} booking number',
      room: 'Room',
      amount: 'Price',
      breakfast: 'Breakfast',
      cancel: 'Cancellation',
      remark: 'Notes',
      luggage: 'Baggage',
      allDone: 'All set',
      stillLeft: 'Left: {n}',
      notDone: 'Not done',
      finished: 'Done',
      cannotRead: 'Could not read the map',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      mapLabel: 'Trip map',
      mapFailed: 'Part of the map could not be opened',
      mapPreparing: 'Preparing the map. It will appear by itself',
    },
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

The first time you open it, the packages the screen needs and the map of all Taiwan (about 130 MB) are downloaded, so the computer Aina runs on has to be online. After that it’s quick.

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
      (trip, evening) =>
        `Open “${trip}” in Aina. In the “Itinerary” table, add Genghis Khan barbecue on the evening of ${evening}, with the type “Meal”.`,
      (trip) => `Add a packing list to “Trip overview” in “${trip}”, for six days and five nights.`,
      (trip) =>
        `Look at the “To prepare” and “Itinerary” tables in “${trip}”. What isn’t done or confirmed yet? List it at the end of “Trip overview”.`,
    ],
    more: {
      doc: '[Documents]: write plans and notes. Agents can embed databases in them.',
      database:
        '[Databases]: keep records that share the same fields, and view them as a table, calendar, timeline or gallery.',
      files:
        '[Files]: keep photos and files here. Excel and CSV files can be imported as databases, and Word files as documents.',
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
    lookAt: (overview) => `Open the [Trip overview](${overview}) to see what it changed.`,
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
