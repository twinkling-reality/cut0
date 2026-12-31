// Made-up footage descriptions for measuring how software finds links between moments of a film.
// Held-out set: written without sight of the rules.

const A = {
  name: "cycling and camping trip of four friends",
  clips: [
    {"day": 4, "said": [[0, "speaker-3", "this is the emergency whistle. nobody loses it"]], "seen": ["a man ties an orange whistle to a frayed blue bootlace", 9]}, // 0
    {"day": 5, "seen": ["three sheep stand in the middle of the road and stare", 0]}, // 1
    {"day": 6, "said": [[0, "speaker-1", "oi. oi that goose has got my whole bun"]], "seen": ["a goose waddles off from the camp table with a bread roll", 9], "heard": [[6, 7, "laughter", 0.85]]}, // 2
    {"day": 9, "said": [[4, "speaker-1", "wait Ines can you even swim"]], "seen": ["four riders look down at a river from a bridge", 1]}, // 3
    {"day": 10, "said": [[1, "speaker-4", "can we agree no more shortcuts from Ravi"]], "heard": [[6, 8, "laughter", 0.85]]}, // 4
    {"day": 12, "said": [[4, "speaker-3", "honestly it's gently undulating from here. trust me"]], "seen": ["a man points up at a very steep switchback road", 7]}, // 5
    {"day": 15, "seen": ["a man in a blue cap sleeps on a bench with his shoes off", 1]}, // 6
    {"day": 15, "said": [[0, "speaker-4", "what have you got in that tin. why's it taped shut"]], "seen": ["a woman slides a small taped tin back into her pannier", 7]}, // 7
    {"day": 16, "seen": ["a woman in a yellow top walks her bike up a steep hill", 7]}, // 8
    {"day": 17, "seen": ["crowds in raincoats stand under a bus shelter", 7]}, // 9
    {"day": 18, "said": [[2, "speaker-1", "did you check the tyre pressure or just squeeze it"]]}, // 10
    {"day": 18, "seen": ["a dented enamel mug with a painted fish is left on a harbour wall", 2]}, // 11
    {"day": 19, "said": [[0, "speaker-3", "you snore. you actually snore like a lorry"]], "heard": [[7, 9, "laughter", 0.81]]}, // 12
    {"day": 20, "seen": ["a chain hangs loose while a man crouches with black fingers", 8]}, // 13
    {"day": 20, "seen": ["a tall man stops his bike, cannot unclip and topples slowly sideways into nettles", 0], "heard": [[6, 8, "laughter", 0.81]]}, // 14
    {"day": 23, "said": [[5, "speaker-1", "did anyone actually sleep. like at all"]]}, // 15
    {"day": 27, "said": [[4, "speaker-3", "right who is eating the biscuits in the night"]], "seen": ["an empty packet is held upside down", 10]}, // 16
    {"day": 30, "said": [[0, "speaker-3", "these tyres are bombproof. I will not get a single puncture"]], "seen": ["a man slaps his front wheel proudly", 8]}, // 17
    {"day": 30, "seen": ["a headlamp bobs around inside a tent after dark", 5]}, // 18
    {"day": 34, "said": [[1, "speaker-3", "I'm never going in that freezing water. not for any money"]], "seen": ["a bearded man stands well back from a mountain stream in a fleece", 3]}, // 19
    {"day": 38, "said": [[4, "speaker-3", "I'd pay real money for a chair right now"]]}, // 20
    {"day": 41, "said": [[5, "speaker-2", "watch your food. the tax man's back"]], "seen": ["a white goose stands beside a picnic blanket", 9], "heard": [[6, 7, "laughter", 0.9]]}, // 21
    {"day": 42, "seen": ["a lake lies flat and grey with one rowing boat on it", 11]}, // 22
    {"day": 46, "said": [[1, "speaker-2", "good morning. why is it six"]]}, // 23
    {"day": 52, "said": [[4, "speaker-4", "psshh. oh you are joking"]], "seen": ["he sits in a ditch with the wheel off and an inner tube round his neck", 5], "heard": [[5, 6, "laughter", 0.85]]}, // 24
    {"day": 57, "seen": ["the girl with the short black hair does a steady front crawl right across the bay", 7]}, // 25
    {"day": 62, "said": [[2, "speaker-2", "pass me the salt if we still have salt"]]}, // 26
    {"day": 63, "seen": ["cars queue behind a tractor on a narrow road", 11]}, // 27
    {"day": 63, "seen": ["a woman tips herself sideways off a log very slowly while the others laugh", 9], "heard": [[7, 9, "laughter", 0.85]]}, // 28
    {"day": 69, "seen": ["wet socks hang from the handlebars", 5]}, // 29
    {"day": 70, "said": [[0, "speaker-2", "no way. that's the fishy cup"]], "seen": ["a cafe owner sets down a chipped mug with a trout on the side", 1]}, // 30
    {"day": 72, "seen": ["the fire smokes badly and everyone shuffles to the other side", 3]}, // 31
    {"day": 73, "seen": ["a woman peels an orange in one long strip", 7]}, // 32
    {"day": 74, "seen": ["a fox backs out of the food bag with a biscuit in its jaws", 3]}, // 33
    {"day": 76, "seen": ["a man slips on the bank and lands with one foot in the stream", 5]}, // 34
    {"day": 76, "said": [[1, "speaker-4", "there's a fountain by the church if anyone needs water"]]}, // 35
    {"day": 79, "seen": ["a girl photographs a painted door", 9]}, // 36
    {"day": 80, "said": [[4, "speaker-1", "which of these is mine. they all look the same wet"]]}, // 37
    {"day": 87, "said": [[3, "speaker-3", "my phone's on four percent so if I vanish that's why"]]}, // 38
    {"day": 87, "seen": ["the tent peg bends flat against a rock", 10]}, // 39
    {"day": 87, "seen": ["a waiter carries four glasses past the leaning bikes", 1]}, // 40
    {"day": 88, "said": [[5, "speaker-1", "oh look. another gentle undulation"]], "seen": ["riders push their bikes up a wall of a hill", 6], "heard": [[6, 8, "laughter", 0.81]]}, // 41
    {"day": 88, "seen": ["a man shaves using the mirror on a parked van", 6]}, // 42
    {"day": 89, "said": [[5, "speaker-3", "who's doing the dishes because it was me last night"]]}, // 43
    {"day": 92, "said": [[0, "speaker-4", "we've got pasta, pasta, and then there's some pasta"]], "seen": ["a hand holds up three packets over an open bag", 7], "heard": [[8, 9, "laughter", 0.81]]}, // 44
    {"day": 98, "said": [[1, "speaker-2", "sing the other one. no the one you actually know the words to"]], "heard": [[5, 6, "laughter", 0.9]]}, // 45
    {"day": 99, "said": [[5, "speaker-2", "it's my gran's ginger cake. I've been saving it for the halfway"]], "seen": ["she peels the tape off a small tin and offers it round", 9]}, // 46
    {"day": 105, "seen": ["the bearded one runs in up to his neck and comes up yelling", 9], "heard": [[8, 10, "laughter", 0.81]]}, // 47
    {"day": 107, "said": [[4, "speaker-2", "my back wheel's making that noise again"]]}, // 48
    {"day": 107, "seen": ["a market street is packed with people and crates of peaches", 0]}, // 49
    {"day": 112, "seen": ["something orange on a blue lace dangles from the branch beside a child at a campsite", 0]}, // 50
    {"day": 114, "said": [[5, "speaker-1", "I've got sand in things that should never have sand"]], "heard": [[9, 10, "laughter", 0.9]]}, // 51
    {"day": 114, "said": [[1, "speaker-2", "the map's saying left but the sign's saying right"]]}, // 52
    {"day": 116, "seen": ["a ferry horn sounds and people hurry down the ramp with bags", 0]}, // 53
    {"day": 121, "seen": ["the sun goes down behind a row of bare hills", 4]}, // 54
    {"day": 125, "seen": ["two old men play cards at a table outside a shop", 3]}, // 55
    {"day": 126, "said": [[2, "speaker-2", "are we stopping here or pushing on to the lake"]]}, // 56
    {"day": 127, "said": [[4, "speaker-3", "is that our turning. Theo. Theo that was our turning"]]}, // 57
    {"day": 131, "said": [[2, "speaker-4", "how far did it say to the next village"]]}, // 58
    {"day": 134, "said": [[1, "speaker-1", "I'm not saying it's cold I'm just saying I can't feel my face"]]}, // 59
    {"day": 142, "seen": ["a boy at a stall wraps a loaf in brown paper", 11]}, // 60
    {"day": 146, "seen": ["a pannier bursts open and tins roll down the road", 5]}, // 61
    {"day": 147, "said": [[3, "speaker-4", "can someone hold this end so I can get the pole in"]]}, // 62
    {"day": 147, "said": [[4, "speaker-2", "it's not a flat. it's just soft. it's a bit flat"]], "heard": [[9, 10, "laughter", 0.72]]}, // 63
    {"day": 148, "seen": ["a girl in a red helmet fills two bottles at a stone tap", 7]}, // 64
  ],
  plants: [
    {"kind": "joke", "from": 2, "to": 21, "what": "goose steals breakfast, later called the tax collector"},
    {"kind": "joke", "from": 5, "to": 41, "what": "Ravi calls a steep climb gently undulating"},
    {"kind": "joke", "from": 14, "to": 28, "what": "Theo falls in slow motion into nettles, later acted out"},
    {"kind": "answer", "from": 3, "to": 25, "what": "whether Ines can swim, seen weeks later"},
    {"kind": "answer", "from": 7, "to": 46, "what": "what is in the taped tin, asked in two clips"},
    {"kind": "answer", "from": 16, "to": 33, "what": "who keeps taking the last biscuit"},
    {"kind": "back", "from": 0, "to": 50, "what": "orange whistle lost and found again as the same object"},
    {"kind": "back", "from": 11, "to": 30, "what": "tin mug with a painted fish turns up again"},
    {"kind": "cause", "from": 17, "to": 24, "what": "boast of never getting a puncture goes wrong"},
    {"kind": "cause", "from": 19, "to": 47, "what": "vow never to get in cold water is broken"},
  ],
};

const B = {
  name: "family year with a workshop and garden",
  clips: [
    {"day": 0, "seen": ["a woman sands a chair leg in small circles", 9]}, // 0
    {"day": 2, "said": [[3, "speaker-3", "dad the dog's got your glove"]], "heard": [[9, 10, "laughter", 0.72]]}, // 1
    {"day": 3, "seen": ["a woman ties up a floppy stem with string", 2]}, // 2
    {"day": 4, "said": [[1, "speaker-4", "is the order due this week or next week"]]}, // 3
    {"day": 5, "said": [[4, "speaker-1", "look what I dug up. a tiny brass key"]], "seen": ["a muddy hand holds a small key with a looped top", 4]}, // 4
    {"day": 7, "seen": ["a girl sings into a wooden spoon", 3]}, // 5
    {"day": 8, "said": [[1, "speaker-1", "it doesn't wobble. it's got movement"]], "seen": ["an old man rocks a three legged stool on the workshop floor", 1], "heard": [[7, 9, "laughter", 0.9]]}, // 6
    {"day": 13, "said": [[1, "speaker-1", "grandpa did you ever actually learn to ride a bike"]], "seen": ["an old man sits on a crate shelling peas", 0]}, // 7
    {"day": 13, "said": [[1, "speaker-3", "did you ring the man about the boiler"]]}, // 8
    {"day": 15, "said": [[2, "speaker-2", "where did you put the good scissors"]]}, // 9
    {"day": 16, "said": [[0, "speaker-3", "come on Brenda. come on you old girl"]], "seen": ["a woman pleads with a smoking electric drill", 2], "heard": [[8, 10, "laughter", 0.81]]}, // 10
    {"day": 17, "said": [[4, "speaker-1", "the neighbour wants to know if we can fix her stool"]]}, // 11
    {"day": 17, "seen": ["three pigeons sit on the fruit netting", 0]}, // 12
    {"day": 18, "said": [[3, "speaker-3", "is this paint or is this yoghurt"]], "heard": [[7, 8, "laughter", 0.72]]}, // 13
    {"day": 22, "said": [[4, "speaker-1", "the kettle's boiled like three times. somebody make the tea"]]}, // 14
    {"day": 22, "said": [[3, "speaker-1", "what are you making back there Mabel. why the curtain"]], "seen": ["a girl drags an old sheet across a corner of the workshop", 11]}, // 15
    {"day": 25, "seen": ["sawdust floats in the light from the workshop window", 4]}, // 16
    {"day": 27, "said": [[2, "speaker-2", "my marble. it went down the crack"]], "seen": ["a child peers into the gap where a blue swirled glass ball has just dropped", 1]}, // 17
    {"day": 27, "said": [[0, "speaker-4", "turn it down a bit I'm trying to count"]]}, // 18
    {"day": 27, "seen": ["leaves blow in through the open workshop door", 8]}, // 19
    {"day": 30, "seen": ["a girl counts coins into a tin on the table", 5]}, // 20
    {"day": 31, "said": [[5, "speaker-1", "I am the king of the shed"]], "seen": ["a little boy marches about with a flowerpot on his head", 11], "heard": [[6, 8, "laughter", 0.85]]}, // 21
    {"day": 33, "seen": ["two children build a tent from a tablecloth and chairs", 1]}, // 22
    {"day": 34, "seen": ["a frozen puddle cracks under a small boot", 10]}, // 23
    {"day": 40, "said": [[3, "speaker-1", "any idea what these seeds are. there's nothing on the envelope"]], "seen": ["a woman shakes flat pale seeds into her palm", 6]}, // 24
    {"day": 44, "said": [[0, "speaker-4", "that shelf won't hold all those paint tins I'm telling you"]], "seen": ["a man stacks tins on a thin shelf", 9]}, // 25
    {"day": 45, "seen": ["a tray of seedlings sits on the windowsill", 0]}, // 26
    {"day": 48, "seen": ["a drill lies on the grass beside an open box of screws", 9]}, // 27
    {"day": 48, "said": [[5, "speaker-4", "can I use the big saw. just once. no. okay"]]}, // 28
    {"day": 50, "said": [[3, "speaker-1", "hold the ladder. no actually hold it"]]}, // 29
    {"day": 53, "seen": ["bees crowd around a purple flowering bush", 9]}, // 30
    {"day": 53, "said": [[0, "speaker-1", "that horse will be finished before the first snow or I'll eat my apron"]], "seen": ["a rough wooden horse head lies on the bench", 1]}, // 31
    {"day": 54, "seen": ["cars are parked nose to tail outside the house", 10]}, // 32
    {"day": 63, "seen": ["a small girl waters a tomato plant and then her own shoes", 1]}, // 33
    {"day": 66, "seen": ["the old man wobbles down the lane on a child's bicycle with his knees out wide", 4], "heard": [[8, 10, "laughter", 0.9]]}, // 34
    {"day": 69, "seen": ["rain fills a wheelbarrow to the brim", 11]}, // 35
    {"day": 72, "said": [[5, "speaker-4", "don't say it. don't you dare say it"]], "seen": ["the shelf hangs by one bracket above a floor covered in white paint", 7]}, // 36
    {"day": 74, "seen": ["a man eats a sandwich standing over the workbench", 7]}, // 37
    {"day": 77, "said": [[4, "speaker-1", "careful that table's got a lot of movement"]], "seen": ["a kitchen table tips and the drinks slide", 8], "heard": [[9, 10, "laughter", 0.85]]}, // 38
    {"day": 79, "said": [[4, "speaker-1", "ow. splinter. don't look at me like that"]]}, // 39
    {"day": 81, "seen": ["she pulls the sheet away to show a tiny house for birds with a red roof", 7]}, // 40
    {"day": 85, "seen": ["a man sweeps curls of wood into a pile", 0]}, // 41
    {"day": 86, "said": [[1, "speaker-1", "the van won't start again"]]}, // 42
    {"day": 95, "said": [[3, "speaker-4", "Brenda would never have let us down like this"]], "seen": ["a man holds a dead lawnmower cord", 4], "heard": [[5, 7, "laughter", 0.85]]}, // 43
    {"day": 96, "seen": ["a hedgehog noses along the bottom of a wall", 2]}, // 44
    {"day": 98, "said": [[5, "speaker-2", "why is there a potato in my coat pocket"]], "heard": [[9, 10, "laughter", 0.85]]}, // 45
    {"day": 98, "said": [[5, "speaker-4", "the radio keeps cutting out when I stand here"]]}, // 46
    {"day": 101, "said": [[3, "speaker-2", "you've got glitter in your eyebrow. how"]], "heard": [[7, 9, "laughter", 0.85]]}, // 47
    {"day": 102, "said": [[1, "speaker-4", "I measured it twice and it's still wrong"]]}, // 48
    {"day": 103, "seen": ["a girl wears a little golden coloured key on a ribbon round her neck", 3]}, // 49
    {"day": 104, "seen": ["runner beans climb a row of canes", 3]}, // 50
    {"day": 107, "said": [[3, "speaker-2", "do we want soup or do we want to order something"]]}, // 51
    {"day": 107, "seen": ["a boy kicks a ball into the cabbages", 9]}, // 52
    {"day": 114, "seen": ["a man planes the edge of a long pale plank", 5]}, // 53
    {"day": 119, "said": [[1, "speaker-2", "happy birthday to you. happy birthday dear grandpa"]], "heard": [[6, 8, "laughter", 0.85]]}, // 54
    {"day": 120, "said": [[0, "speaker-1", "all hail"]], "seen": ["dad lowers a bucket onto his own head and bows to the child", 4], "heard": [[6, 7, "laughter", 0.9]]}, // 55
    {"day": 120, "said": [[3, "speaker-3", "mum it's not a weed you planted it"]], "heard": [[6, 8, "laughter", 0.9]]}, // 56
    {"day": 124, "said": [[5, "speaker-4", "that drawer sticks every single time it rains"]], "seen": ["a hand yanks at a kitchen drawer", 10]}, // 57
    {"day": 130, "seen": ["a boy draws on an offcut with a thick pencil", 5]}, // 58
    {"day": 131, "said": [[5, "speaker-4", "so they were pumpkins. the whole lot of them"]], "seen": ["huge orange gourds sit all over the lawn", 5]}, // 59
    {"day": 138, "seen": ["a painted horse on curved runners rocks in the front room while snow falls outside", 1]}, // 60
    {"day": 140, "seen": ["a man lifting a rotten board picks a dusty blue glass bead out of the dirt", 0]}, // 61
    {"day": 143, "said": [[2, "speaker-1", "that glue needs till tomorrow so nobody touch it"]], "seen": ["a woman sets two clamps on a board", 10]}, // 62
    {"day": 144, "said": [[5, "speaker-3", "we've got so many courgettes it's a problem"]], "heard": [[9, 11, "laughter", 0.85]]}, // 63
    {"day": 144, "said": [[5, "speaker-1", "it's going to frost tonight should we cover something"]]}, // 64
  ],
  plants: [
    {"kind": "joke", "from": 6, "to": 38, "what": "grandpa calls a wobbly stool a feature"},
    {"kind": "joke", "from": 10, "to": 43, "what": "shouting at the drill, later called back as encouraging it"},
    {"kind": "joke", "from": 21, "to": 55, "what": "boy wears a flowerpot as a hat, later repeated"},
    {"kind": "answer", "from": 15, "to": 40, "what": "what Mabel is building behind the curtain, answered by sight"},
    {"kind": "answer", "from": 24, "to": 59, "what": "what the seeds in the unlabelled envelope are, asked twice"},
    {"kind": "answer", "from": 7, "to": 34, "what": "whether grandpa ever learned to ride"},
    {"kind": "back", "from": 4, "to": 49, "what": "brass key found in the flowerbed turns up"},
    {"kind": "back", "from": 17, "to": 61, "what": "blue marble lost down a gap reappears"},
    {"kind": "cause", "from": 25, "to": 36, "what": "warning about the shelf comes true"},
    {"kind": "cause", "from": 31, "to": 60, "what": "plan to finish the rocking horse before winter is done after all"},
  ],
};

export const SETS = [A, B];
