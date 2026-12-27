// The made-up films of many-chats.mjs: what each is about, in whose words, and what is seen in its clips. Every name, word
// and place is made up. A film is told in other words by another seed, so that what reads it is not built for one of them.
const seen = (...list) => list;

export const WORLDS = [
  {
    id: 'lake', title: 'Five days at the lake', about: [/lake/i, /raft/i],
    premise: 'Four friends spend five days at a lake and build a raft that sinks twice before it carries them.',
    parts: [['Opening', 'The lake before anybody is awake'], ['Drive', 'All of them in one small car'], ['Market', 'Food for five days, and the rope for the raft'], ['Raft', 'It is built, it sinks, it is built again'], ['Storm', 'A night under the tin roof'], ['Ending', 'It carries them, and they go home']],
    songs: [['Slow Tide', 'Opening'], ['Tin Roof', 'Storm']], instruments: ['the piano one', 'the guitar one', /piano/i, 'the guitar is too sad for it'],
    clips: seen('fog over the water', 'the jetty from above', 'a kettle on the stove', 'boots by the door', 'the small car in the yard', 'hands on the wheel', 'rain on the window', 'a road between trees', 'onions in a net', 'the stall with the rope', 'coins on a plate', 'a woman weighs plums', 'planks on the grass', 'a hammer and nails', 'the raft on two barrels', 'two of them carry a barrel', 'the raft goes under', 'laughing in the water', 'the raft from the jetty', 'clouds over the hill', 'the tin roof', 'a candle', 'cards on the table', 'water in the boat', 'lightning behind the hill', 'wet socks on a line', 'the first sun', 'all four on the raft', 'the paddle', 'waving at the shore', 'the empty jetty', 'the car leaves', 'the radio', 'a map on the knees', 'the bread', 'a swallow under the roof'),
    dog: 'the dog runs along the jetty', gone: 'the man with the red hat', kept: ['the hand on the wet rope', 'the last look back'], back: 'the long look over the water', out: 'the girl at the stall',
    firm: 'the three shots on the raft', tried: { name: 'from the air', words: 'the opening from the air feels like an advert, leave it', is: [/from the air/i, /advert/i], why: 'Begins high over the lake and comes down to the jetty.', asked: 'try an opening from the air' },
    turned: { words: 'no fire at the end, it is too dark and you see nothing', is: [/fire/i, /too dark|see nothing/i] }, slower: { name: 'slower', words: 'the slower market is nice, maybe later, not now', is: [/slower/i, /maybe later|not now/i], why: 'Longer shots at the stalls, the same song.', asked: 'try the market slower' },
    last: { name: 'fewer stalls', why: 'Two stalls less, so that the rope is found sooner.', next: 'one song only', nextWhy: 'The song of the drive plays on through the market.', is: /fewer stalls/i, nextIs: /one song only/i },
    board: { title: 'Where does the storm go?', question: 'Does the storm come before the raft or after it?', options: ['Before the raft', 'After the raft'], text: 'after it, the calm has to come first', is: /after (?:the raft|it)/i }, waits: ['May the ride go first?', 'May the ride in the car go to the very start?', /ride/i],
    asks: ['is there a better shot of the dog?', /better shot of the dog/i],
  },
  {
    id: 'orchard', title: 'The old orchard', about: [/orchard|cider/i, /grand(?:father|mother)/i],
    premise: 'A family comes back to the orchard of their grandfather to press cider one last time before it is sold.',
    parts: [['Arrival', 'The gate, and nobody has been here for years'], ['House', 'Rooms with sheets over the chairs'], ['Harvest', 'Ladders, apples, wasps'], ['Press', 'The old press that sticks'], ['Supper', 'One long table under the trees'], ['Goodbye', 'The gate is shut again']],
    songs: [['Windfall', 'Harvest'], ['Long Table', 'Supper']], instruments: ['the one with the cello', 'the one with the drums', /cello/i, 'the drums are too cheerful for a goodbye'],
    clips: seen('the rusty gate', 'grass up to the knee', 'a key that does not turn', 'dust in the light', 'sheets over chairs', 'the clock that stands', 'letters in a drawer', 'the kitchen tap', 'ladders in the trees', 'apples in a bucket', 'a wasp on a pear', 'baskets on the cart', 'the cart in the mud', 'the big wheel of the press', 'juice in the stone', 'somebody turns the wheel', 'the press sticks', 'oil on the screw', 'it turns again', 'glasses on a tray', 'the long table', 'candles in jars', 'bread and cheese', 'an old song on the radio', 'moths at the lamp', 'chairs in the grass', 'the empty glasses', 'morning in the trees', 'boxes in the car', 'the drawer is empty', 'the gate shuts', 'the road away', 'a hand on the bark', 'names cut in the tree', 'the swing', 'a photograph on the wall'),
    dog: 'the donkey looks over the wall', gone: 'the neighbour on the phone', kept: ['the hands on the big wheel', 'the light goes out in the kitchen'], back: 'the table seen from the tree', out: 'the boy behind the cart',
    firm: 'the three shots at the press', tried: { name: 'with the photograph', words: 'starting on the photograph gives it all away, leave it', is: [/photograph/i, /gives it all away/i], why: 'Begins on the picture of him at the press and goes out to the trees.', asked: 'try to begin with the photograph' },
    turned: { words: 'no drone at the end please, it looks like they sell the place', is: [/drone/i, /sell/i] }, slower: { name: 'without the song', words: 'the harvest without the song is good but not now, maybe for the long one', is: [/without the song/i, /not now|maybe for the long/i], why: 'Only the ladders and the wasps are heard.', asked: 'try the harvest without the song' },
    last: { name: 'only the baskets', why: 'The ladders go, the baskets tell it alone.', next: 'wasps louder', nextWhy: 'The wasps stand over the song.', is: /only the baskets/i, nextIs: /wasps louder/i },
    board: { title: 'Who speaks first?', question: 'Does the grandmother speak at the gate or in the house?', options: ['At the gate', 'In the house'], text: 'in the house, nobody says a word at the gate', is: /in the house/i }, waits: ['May the letters be read?', 'May the letters in the drawer be read aloud?', /letters/i],
    asks: ['do we have the bell of the village?', /bell of the village/i],
  },
  {
    id: 'tram', title: 'Line nine', about: [/tram|line nine/i, /driver|last (?:run|day|ride)/i],
    premise: 'On the last day of tram line nine its driver takes the people of the street along for one more ride.',
    parts: [['Depot', 'Before six, the tram is washed'], ['First Run', 'The usual faces'], ['Noon', 'The street eats'], ['Party', 'Everybody gets on'], ['Night Run', 'Only those who want no end'], ['Last Stop', 'The lights go off']],
    songs: [['Rails', 'First Run'], ['Everybody On', 'Party']], instruments: ['the brass band', 'the accordion', /brass/i, 'the accordion is what everybody would take'],
    clips: seen('water runs off the tram', 'the big key', 'the driver and his flask', 'the depot doors', 'the first bell', 'a woman with a cello case', 'school bags', 'the bend by the bakery', 'coins in the box', 'the baker waves', 'soup in the window', 'pigeons on the wire', 'a chair on the pavement', 'balloons through the door', 'a brass band on the steps', 'dancing in the aisle', 'the driver laughs', 'cake on the dashboard', 'a child rings the bell', 'the street from the back window', 'lamps go by', 'somebody sleeps', 'the river under the bridge', 'two at the back seat', 'the timetable is taken down', 'the last passenger', 'the number is unscrewed', 'the lights go off', 'the empty hall', 'keys on a hook', 'frost on the rails', 'the ticket roll', 'gloves on the wheel', 'the switch is thrown', 'a dog waits at the stop', 'the mirror'),
    dog: 'the cat on the ticket machine', gone: 'the man who films himself', kept: ['the hand over the brass handle', 'the number nine in the rain'], back: 'the whole street gets on', out: 'the nurse by the door',
    firm: 'the three shots of the dance', tried: { name: 'backwards', words: 'telling it backwards is clever and I felt nothing, leave it', is: [/backwards/i, /felt nothing/i], why: 'Begins with the lights going off and goes back to the morning.', asked: 'try to tell the start backwards' },
    turned: { words: 'no black at the end with text, nobody reads that', is: [/text/i, /nobody reads/i] }, slower: { name: 'one shot', words: 'the noon in one shot is lovely, keep it for the long version, not this one', is: [/one shot/i, /long version|not this one/i], why: 'The bend by the bakery and nothing else.', asked: 'try noon in one single shot' },
    last: { name: 'no pigeons', why: 'The wires go, so that the soup comes sooner.', next: 'bells through', nextWhy: 'The bell rings on into the party.', is: /no pigeons/i, nextIs: /bells through/i },
    board: { title: 'Does he say goodbye?', question: 'Does the driver speak at the last stop or only look?', options: ['He speaks', 'He only looks'], text: 'only looks, he has said it all by then', is: /only looks/i }, waits: ['May the band play twice?', 'May the band be heard already in the morning?', /band/i],
    asks: ['did anybody film the tram from the bridge?', /tram from the bridge/i],
  },
];

// What they say of any shot, in the words of a phone. {what}: what is seen there.
export const SAYS = {
  longer: ['longer', 'a bit longer please', 'hold this longer', 'this is too short', 'let it breathe', 'give this more time', 'cuts away too soon'],
  shorter: ['too long', 'shorter', 'a bit shorter', 'this drags', 'trim this', 'too long for me', 'can this be shorter'],
  quieter: ['the music is too loud here', 'music quieter', 'turn the music down here', 'the song is a bit loud'],
  louder: ['music louder here', 'turn the music up a bit', 'I can hardly hear the music'],
  out: ['take this out', 'this can go', 'I do not need this one', 'please remove this'],
  liked: ['nice', 'I like this', 'good', 'this works', 'yes, like that', 'lovely', 'better now'],
  keep: ['keep this', 'keep this shot', 'this one stays', 'love it, keep it'],
  other: ['why does it jump here?', 'the colours are a bit cold', 'who is that?', 'can we see more of the faces here', 'something is off with the sound', 'the light is strange', 'this comes a bit out of nowhere', 'I would like a pause before this', 'is that the same day?', 'the cut is hard here'],
};
