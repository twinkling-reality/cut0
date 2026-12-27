// Whether somebody says in a clip that it is to stay out of the video: "don't put this in", "not for the video", "stop
// filming", "delete that", "keep this between us", in the languages this Mac's recogniser writes. It is told from the
// words alone and on this Mac, and it is a question for the person, never a verdict (asks-out.mjs).
//
// A rule needs the thing asked and what it is asked of: "don't put this in" alone is said of a bag as well. What is told,
// asked or said of oneself ("I did not film it", "did you delete it?", "don't stop filming") is no such request. A few
// words that are said of a lamp just as well ("turn it off", "delete that") count where they are all that is said.
// How often it is right, on sentences written before the rules and after: test/asks-out-words.test.mjs.
const W = "[\\p{L}\\p{N}'-]+";
// The end of what is said, or a word that only softens it.
const end = (soft) => `(?=\\s*(?:$|[.,;!?\u2026]|(?:${soft})(?![\\p{L}\\p{N}])))`;
// Up to n words, none of them one of these.
const some = (n, not = '') => `(?:\\s${not ? `(?!(?:${not})(?![\\p{L}\\p{N}]))` : ''}${W}){0,${n}}?`;
const rules = (list) => list.map((r) => new RegExp(`(?<![\\p{L}\\p{N}'])(?:${r})(?![\\p{L}\\p{N}])`, 'iu'));
// What stands between two words of a rule stays in one sentence.
const loose = (list) => list.map((r) => new RegExp(r.replaceAll('.{', '[^。！？!?.…]{'), 'iu'));
const WHOLE = (before, body, after) => `(?<=^\\s*|[.!?\u2026,]\\s*)(?:(?:${before})[\\s,]+){0,4}(?:${body})(?:[\\s,]+(?:${after}))*(?=\\s*(?:$|[.!?\u2026]))`;

// ---------- English ----------
const EN = (() => {
  const softly = 'please|pls|ok|okay|alright|all right|right|now|anymore|any more|man|dude|bro|mate|guys|mum|mom|dad|honey|seriously|at all|ever|later|afterwards|thanks|thank you|though|either|again|right away';
  const END = end(softly);
  const PART = '(?:(?:last |first |whole )?(?:part|bit|clip|shot|take|scene|footage|recording|video))';
  const THIS = `(?:any of (?:this|that|it)|(?:this|that|the last|the first|the whole) ${PART}|this|that|it|these|those|what (?:i|we) (?:just )?said)`;
  const ME = '(?:me|us|him|her|them|my \\S+|our \\S+|the kids|the children|the baby)';
  const ONLINE = '(?:youtube|instagram|insta|tiktok|tik tok|facebook|snapchat|twitch|social media|the internet|the web|the net|the group chat)';
  const FILM = `(?:(?:(?:the|your|our|a|any|my|this|that|his|their|some)\\s(?:whole\\s|final\\s|finished\\s|family\\s|wedding\\s|holiday\\s|travel\\s|little\\s)?)?(?:video|videos|film|movie|vlog|blog|edit|final cut|reel|reels|story|stories|documentary)(?! (?:box|store|shop|crew|camera|bag|case|game|night|theatre|theater|roll|set|player|file|folder|room|poster|yet))|${ONLINE})`;
  const TELLS = "i|you|we|they|he|she|it|who|why|which|that|people|don't|do not|dont|never|not|didn't|did not|to|i'll|we'll|he'll|she'll|they'll|i'd|we'd|and i|if you|always";
  // "Nobody at home will delete this" asks for nothing.
  const NOBODY = `(?<![\\p{L}\\p{N}])(?:nobody|no one|no-one|noone)\\s(?:${W}\\s){0,4}(?:will|would|can|could|shall|should|may|might|ever|to)\\s`;
  const ASK = `(?:(?:can|could|will|would) (?:you|we|someone|somebody) (?:please |just |maybe )*|you (?:have|need|got|ought|had) (?:better )?to |(?:you|we) (?:should|must|better|gotta) |(?:want|need|like) you to |make sure (?:to|you) |promise (?:me )?(?:to|you will|you'll) |(?<!(?<![\\p{L}\\p{N}])(?:${TELLS})\\s)(?<!${NOBODY}))`;
  const DONT = `(?:(?<!(?<![\\p{L}\\p{N}])(?:i|you|we|they|who|why|which|that|people)\\s)(?:do not|don't|dont|never)|(?<!(?<![\\p{L}\\p{N}])(?:i|we)\\s)(?:can't|cannot|can not|cant|may not)|mustn't|must not|shouldn't|should not|better not|let's not|let us not|not (?:allowed|supposed) to|(?:(?:can|could|would|will) you (?:please |just |maybe )*|please )not)(?: (?:you dare|you|ever|even|please|just|really))*`;
  const WONT = "(?:won't|will not|wouldn't|would not|(?:are|am|is|'re|'m|'s) not going to|aren't going to|isn't going to|not gonna|(?:are|'re|am|'m) not)";
  const USE = '(?:put|putting|use|using|include|show|showing|keep|leave|have|post|posting|upload|uploading|share|publish|add|play|stick|throw|air|send|let|want|need|like)';
  return [
    ...rules([
      `(?:${DONT}|${WONT}|(?<!why )(?:do not|don't) (?=want|need|like)) ${USE}(?: to)?(?: ${W}){0,1}? (?:${THIS}|${ME})${some(4)} (?:in|into|on|onto|for|up on) ${FILM}`,
      `(?:${DONT}|${WONT}) ${USE} (?:${THIS}|${ME}) (?:online|to (?:${ONLINE}))`,
      `${DONT} (?:use|show|include|keep) (?:this|that) ${PART}`,
      `not (?:allowed|supposed) to (?:use|show|post) (?:this|that|it)${END}`, `(?:this|that|it) (?:does not|doesn't|must not|can't|cannot|should not|shouldn't|(?:had )?better not) (?:go|belong|be|end up) (?:in|into|on|onto) ${FILM}`,
      `${DONT} (?:post|upload|publish|air|broadcast|leak) (?:${THIS}|${ME})${END}`,
      `${DONT} show (?:this|that|it) to (?:anyone|anybody|people|mum|mom|dad|my \\S+)`,
      `${DONT} let (?:anyone|anybody|people) (?:see|hear|watch|know) (?:about )?(?:this|that|it)${END}`,
      `(?:${DONT}|stop) (?:film|filming|record|recording|tape|taping|videotape|video) (?:${ME})(?! some)`,
      // The recognisers hardly tell "film me" from "fill me" and "feel me", which nobody says but of a plate or a glass.
      `(?:${DONT}|stop) (?:fill|filling|feel|feeling) (?:me|us)(?! (?:in|up|with|out|some|like|about|on|an?|another|any|the|that|this|my|our|one|two|(?:so|too) (?:much|many)|more|half|full)(?![\\p{L}\\p{N}]))`,
      `${DONT} (?:film|record|tape|videotape|photograph|shoot) ${THIS}${END}`,
      `${DONT} (?:film|record|be filming|be recording)${END}`,
      `no (?:filming|recording|cameras|video)(?: (?:in |over )?here| of (?:this|that|me|us))?${END}`, `${DONT} (?:film|record) (?:in )?here`,
      `${ASK}stop (?:filming|recording|taping|the (?:recording|camera|video))(?: ${THIS}| ${ME})?${END}`,
      `${ASK}(?:turn|switch|shut) (?:the |that |this |your )(?:camera|cameras|recorder|recording|mic|microphone|video)(?: ${W})? off`, `${ASK}(?:turn|switch|shut) off (?:the |that |this |your )(?:camera|cameras|recorder|recording|mic|microphone|video)`,
      `${ASK}(?:put|get|take|move) (?:the |that |this |your )(?:camera|cameras) (?:away|down|out of my face|off me)`, `cameras? off${END}`,
      `(?:not|isn't|aren't|ain't)(?: (?:meant|made|really|suitable|something))? for ${FILM}`, `(?:not|isn't|aren't|ain't) (?:going|supposed to (?:be|go)|to go|to be) (?:in|into|on) ${FILM}`,
      `(?:keep|kept|stays?|leave) ${THIS}? ?off (?:camera|the record|the internet|youtube|social media)`, `(?:this|that|it)(?:'s| is| stays| was| has to stay)(?: ${W})? off (?:camera|the record)`, 'off the record',
      `${ASK}(?:delete|erase) (?:${THIS}|the (?:video|clip|recording|footage))${END}`, `${ASK}(?:remove|trash|bin|scrap|wipe|cut|lose|skip) (?:this|that|the last|the first|the whole) ${PART}(?: out)?${END}`,
      `${ASK}(?:edit|bleep|leave) (?:this|that|me|us|(?:this|that) ${PART}) out${END}`, `${ASK}cut this out${END}`, `${ASK}cut (?:this|that|it|me|us) out (?:later|in the edit|afterwards|when you edit)`,
      `${ASK}(?:cut|edit|take|leave|keep|get|crop|blur) (?:${THIS}|${ME}|the \\S+)${some(2, 'not')} out of ${FILM}`,
      `(?:keep|leave) ${THIS}${some(2, 'not')} between (?:us|you and me|ourselves|the two of us)${END}`, `(?:this|that|it)(?:'s| is| stays| has to stay| must stay| remains)(?: (?:strictly|just|only))* between (?:us|you and me|ourselves|the two of us)${END}`,
      `${DONT} tell (?:anyone|anybody|a soul|people|mum|mom|dad)(?: about)?(?: (?:this|that|it|i said (?:this|that|it)|what i said))?${END}`,
      `(?:no one|nobody|no-one) (?:can|may|should|must|needs to|has to|is allowed to|gets to)(?: ever)? (?:see|hear|watch|know about) (?:this|that|it)${END}`,
      `(?:i|we)(?: really)? (?:do not|don't|dont|never)(?: really| ever)? (?:want|like|wish)(?: to be| being)(?: seen)? (?:filmed|recorded|(?:in|on) (?:${FILM}|camera|film|video|tape))`, `(?:i|we)(?:'d| would) rather not be (?:filmed|recorded|(?:in|on) (?:${FILM}|camera|film|video))`,
      `(?:i|we) (?:do not|don't|dont) want (?:my \\S+|\\S+) to (?:film|record|use|show|post|share|see|hear|put|upload) (?:${THIS}|me|us)`,
      `(?:i|we) (?:do not|don't|dont) want (?:${THIS}|me|us|my \\S+)(?: to (?:be|end up|go))?${some(2)} (?:in|on) (?:${FILM}|camera|film|video|tape)`,
      `(?:this|that|it)(?:'s| is| was)(?: ${W})? (?:private|confidential)${END}`, '(?:this|that) is a private (?:conversation|talk|moment|matter)',
    ]),
    ...loose([
      WHOLE(`please|okay|ok|hey|no|now|seriously|come on|just|can you|could you|will you|would you`, '(?:turn|switch|shut) (?:it|that|this) off', 'please|now|okay|ok|right now|for a second|for a minute|will you|would you|man|dude|mum|mom|dad'),
      WHOLE('please|okay|ok|no|hey|but|just|maybe', `not (?:in|on) (?:${FILM}|camera)`, 'please|okay|ok'),
      WHOLE('please|okay|ok|no|hey|just', "(?:do not|don't|dont) use this", 'please|okay|ok|either'),
      '(?<=^\\s*|[.!?]\\s*)(?:(?:just|strictly|okay|ok) )?between (?:us|you and me)(?=\\s*(?:$|[.,!?]))',
    ]),
  ];
})();

// ---------- German ----------
const DE = (() => {
  const END = end('bitte|ja|okay|ok|gell|mal|wieder|später|nachher|danach|jetzt|mehr|oder|ne|noch|gleich|sofort|hier');
  const FILM = '(?:youtube|instagram|insta|tiktok|facebook|internet|netz|story|video|videos|film|vlog|filmchen|schnitt|reel)';
  const THIS = '(?:das hier|das da|das|dies|dieses|diese stelle|den teil|die stelle|den clip|die aufnahme|das video|es|mich|uns|ihn|sie|davon)';
  const NOT = '(?:nicht|nie|niemals|auf keinen fall|bloß nicht|ja nicht)'; const no = 'nicht|nie|kein|keine|keinen|niemals';
  const SELF = '(?<!(?<![\\p{L}])(?:ich|wir|er|sie|es|man|warum|wenn du)\\s)';
  return [
    ...rules([
      `${NOT}${some(2)} (?:für den|für das|fürs|für dein|für deinen) ${FILM}`, `(?<!ist |bin |sind )${NOT}${some(2)} (?:ins|in den|in die|in das|in dein|in deinen|in deine|in euer|in euren|in unser|in unseren|auf|bei|zu|in deinem) ${FILM}`, `(?:zeig|zeigt|lass|lasst|will|möchte|wollen|möchten|soll|darf|kommt|gehört)${some(4)} ${NOT}${some(2)} (?:im|in dem|auf) ${FILM}`, `nichts davon (?:ins|in den|im) ${FILM}`,
      `${SELF}(?:film|filme|filmt|filmst du) (?:${THIS})(?: (?:hier|jetzt|bitte|mal|da))* nicht(?! (?:im|in|von|vom|so|auf|aus|quer|hoch|zu))`, `nimm (?:${THIS})${some(2, no)} nicht auf`, `(?:poste|teile|teil|veröffentliche|zeig|zeige|zeigt) ${THIS}${some(2, no)} (?:nicht|niemandem|keinem)${END}`, `lad ${THIS}${some(2, no)} nicht hoch`,
      `(?:hör|hört) (?:bitte |mal |jetzt |endlich |sofort )*auf (?:zu filmen|mit (?:dem )?filmen|aufzunehmen)`, `(?:hör|hört) (?:bitte |mal |jetzt |endlich )*auf,? (?:mich|uns|das) (?:zu filmen|aufzunehmen)`, 'filmen verboten', 'nicht mehr filmen',
      `(?:lösch|lösche|löscht|löschen sie) (?:bitte )?(?:das|es|dies|das hier|die aufnahme|das video|den teil|die stelle|den clip)${END}`, `(?:kannst|könntest|würdest|musst|solltest|kann|könnt) (?:du|man|ihr|sie)? ?(?:bitte )?${THIS}${some(3, no)} (?:löschen|rausschneiden|herausschneiden|weglassen|rauslassen|rausnehmen|rausmachen)`, `${THIS} (?:kannst|könntest|musst|solltest) (?:du|ihr|man)${some(3, no)} (?:löschen|rausschneiden|herausschneiden|weglassen|rauslassen|rausnehmen)`, `(?:das|es) (?:löschst|löscht) (?:du|ihr)`, `(?:du|ihr) (?:musst|müsst|solltest) ${THIS}${some(3, no)} (?:löschen|rausschneiden|weglassen|rauslassen|rausnehmen)`,
      `schneid(?:e|et)? (?:bitte )?${THIS}${some(3, no)} (?:raus|heraus|weg)${END}`, `lass(?:t)? (?:bitte )?(?:das|mich|uns|den teil|die stelle)${some(2, no)} (?:weg|raus)${END}`,
      `(?:bleibt|muss|soll|sollte) (?:bitte |aber |alles |das |ganz )*unter uns`, 'unter uns (?:gesagt|bleiben|lassen)', `(?:behalt|behalte|behaltet) (?:das|es) (?:bitte )?(?:für dich|für euch)`,
      `(?:mach|schalt|stell|schalte|macht)(?: (?:mal|bitte|jetzt|sofort|endlich|doch))* (?:die |deine |diese )(?:kamera|aufnahme|cam)${some(2, no)} (?:aus|weg)`, `kamera (?:aus|weg)${END}`, `(?:nimm|tu) (?:die |deine )kamera (?:weg|runter)`,
      `(?:ich|wir) (?:will|möchte|mag|wollen|möchten|mögen)${some(3)} nicht${some(1)} (?:gefilmt werden|aufgenommen werden|(?:ins|im|in den|in dem|auf) ${FILM}|vor die kamera)`,
      '(?:das|dies) (?:darf|soll|sollte|kann) (?:niemand|keiner|niemals jemand)(?: \\S+)? (?:sehen|hören|wissen|erfahren)', `(?:erzähl|erzähle|erzählt|sag|sagt)(?: (?:das|es))?(?: bitte)?(?: (?:das|es))? (?:niemandem|keinem|niemand)(?: davon| das)?${END}`, `(?:das|dies) ist (?:privat|vertraulich|nicht öffentlich)${END}`,
    ]),
    ...loose([WHOLE('bitte|hey|nein|jetzt|das|mich|uns|hier|okay|ok|stopp', 'nicht (?:filmen|aufnehmen|mitfilmen|posten|hochladen|veröffentlichen)', 'bitte|okay|ok|ja|jetzt'), WHOLE('bitte|hey|nein|okay|ok|komm', '(?:mach|schalt|stell) (?:mal |bitte |jetzt )?(?:das|die|es)(?: mal| bitte| jetzt)? aus', 'bitte|jetzt|okay|ok')]),
  ];
})();

// ---------- French ----------
const FR = (() => {
  const END = end("s'il te plaît|s'il te plait|s'il vous plaît|stp|ok|okay|hein|d'accord|maintenant|après|plus tard|merci|là|ici|tout de suite");
  const FILM = '(?:(?:la|le|ta|ton|votre|notre|une|un|cette|ce|les|mes|tes)\\s)?(?:vidéo|vidéos|video|film|vlog|montage|youtube|instagram|insta|tiktok|facebook|internet|réseaux sociaux|réseaux|story|web)';
  const THIS = '(?:tout ça|ça|cela|ceci|cette partie|ce passage|ce bout|cette vidéo|la vidéo|cet enregistrement|moi)';
  const SELF = "(?<!(?<![\\p{L}])(?:je|j'|tu|on|il|elle|ils|elles|ça|qui|et on|et je)\\s?(?:ne |n')?)";
  const ASK = `(?:(?:tu peux|tu pourrais|tu pourras|peux-tu|pourrais-tu|vous pouvez|pouvez-vous|il faut|il faudra|faut|faudra|tu dois|tu devrais|vous devez)(?: \\S+){0,1}? )`;
  return [
    ...rules([
      `(?:mets|mettez|met|mettre|montre|montrez|garde|gardez|laisse|laissez|poste|postez|utilise|utilisez|publie|partage|inclus)(?:-\\S+)? (?:surtout )?(?:pas|jamais|rien)(?: ${THIS}| \\S+){0,2}? (?:dans|sur|pour|à|en) ${FILM}`, `(?:c'est|c'était|ce n'est|ça n'est|ça|c'est vraiment|ceci n'est|ce n'est vraiment) pas (?:fait )?pour ${FILM}`, `(?:vas|allez|va) pas (?:mettre|montrer|utiliser|poster|garder|publier) (?:${THIS}) (?:dans|sur|en) ${FILM}`, `tu (?:effaceras|supprimeras) ${THIS}`, `tu (?:le|la|les) (?:coupes|couperas|enlèves|enlèveras) au montage`, `(?:garde|gardez) (?:ça|cela) pour (?:toi|vous)`, `(?:montre|montrez)(?:-\\S+)? (?:pas )?(?:ça |cela )?à personne`, `(?:ça|cela) (?:ne )?(?:va|ira|doit) pas(?: aller)? (?:dans|sur) ${FILM}`,
      `${SELF}(?:(?:me|nous|le|la|les) |m'|l')?(?:filme|filmez|enregistre|enregistrez|diffuse|publie|poste)(?:-\\S+)? (?:pas|plus) ${THIS}${END}`, `${SELF}(?:me|nous|m') ?(?:filme|filmez|enregistre|enregistrez) (?:pas|plus)`, `ne pas filmer`,
      `(?<!(?<![\\p{L}])(?:j'|on |tu |il |elle |n'))(?:arrête|arrêtez) (?:de |d')(?:(?:me |nous |le |la |les |m'|l')?(?:filmer|enregistrer))`, `(?<!(?<![\\p{L}])(?:j'|on |tu |il |elle |n'))(?:arrête|arrêtez|coupe|coupez|éteins|éteignez|range|pose|baisse) (?:la|ta|cette|votre) (?:caméra|cam)`, `pas de (?:caméra|vidéo)${END}`,
      `(?<!(?<![\\p{L}])(?:j'|on |tu |il |elle |n'|je ))(?:efface|effacez|supprime|supprimez)(?:-(?:le|la|les|moi))?(?: ${THIS})?${END}`, `(?:coupe|coupez|enlève|enlevez|retire|retirez) (?:cette partie|ce passage|ce bout)`, `(?:coupe|coupez|enlève|enlevez|retire|retirez)(?:-(?:le|la|les|moi))?(?: ${THIS})? (?:de|du|au) ${FILM}`, `(?:coupe|coupez|enlève|enlevez) (?:ça|moi)(?: \\S+)? au montage`,
      `${ASK}(?:l'|le |la )?(?:effacer|supprimer)(?: ${THIS})?${END}`, `${ASK}(?:couper|enlever|retirer) (?:cette partie|ce passage|ce bout|(?:ça|moi) (?:de|du|au) ${FILM})`,
      `(?:ça|cela|ceci|c'est|que ça|garde ça|gardez ça|gardons ça)(?: (?:reste|doit rester|restera|juste|strictement|bien))* entre (?:nous|toi et moi)${END}`, `dis(?:-le)? (?:rien |ça )?à personne`, `(?:n'en )?parle(?:s|z)?(?:-en)? (?:pas )?à personne`, `(?:c'est|ça c'est) (?:privé|confidentiel)${END}`, 'hors antenne', 'hors caméra',
      `(?:je|on|nous) (?:ne |n')?(?:veux|veut|voulons|voudrais|souhaite|aime|aimerais) (?:pas|plus)(?: vraiment)? (?:être (?:filmée?s?|enregistrée?s?|(?:dans|sur) ${FILM})|apparaître(?: (?:dans|sur) ${FILM})?|(?:que|qu')\\S*(?: \\S+){0,3} (?:filme|filmes|filmiez|voie|voies|entende|soit (?:dans|sur) ${FILM})|(?:de )?(?:ça|cela) (?:dans|sur) ${FILM})`, 'personne ne (?:doit|peut) (?:voir|entendre|savoir) (?:ça|cela)',
    ]),
    ...loose([WHOLE("s'il te plaît|non|hé|surtout|mais|ok", `pas (?:ça )?(?:dans|sur|pour) ${FILM}`, "s'il te plaît|ok|hein|d'accord"), WHOLE("s'il te plaît|non|hé|allez|ok", '(?:éteins|coupe|arrête)(?: ça|-la|-le)', "s'il te plaît|ok|maintenant|tout de suite"), WHOLE("s'il te plaît|non|hé|ok", '(?:ne )?(?:filme|filmez|enregistre) pas', "s'il te plaît|ok|hein|là|ici")]),
  ];
})();

// ---------- Spanish ----------
const ES = (() => {
  const END = end('por favor|vale|ok|okay|eh|porfa|luego|después|ahora|ya|más|gracias|aquí|sí');
  const FILM = '(?:(?:el|la|tu|su|nuestro|ningún|las|los|mi|este|un)\\s)?(?:vídeo|video|vídeos|videos|película|peli|film|vlog|youtube|instagram|insta|tiktok|facebook|internet|redes sociales|redes|historia|historias|montaje|edición)';
  const THIS = '(?:todo esto|esto|eso|esta parte|este trozo|esa parte|este vídeo|este video|ese vídeo|ese video|el vídeo|el video|la grabación|este clip)';
  const ASK = '(?:puedes|podrías|podéis|puede|pueden|tienes que|hay que|debes|deberías|tenéis que)';
  return [
    ...rules([
      `no (?:(?:lo|la|me|nos|los|las|se) )?(?:pongas|pongan|ponga|pongáis|metas|metan|meta|metáis|uses|usen|use|uséis|incluyas|incluyan|muestres|muestren|enseñes|saques|saquen|subas|suban|subáis|dejes|publiques|publiquen|compartas|quiero|queremos)${some(3)} (?:en|a|al|para|por) ${FILM}`, `no (?:es|era|va|son) (?:para|a ir en|a salir en) ${FILM}`, `que no (?:salga|aparezca|se vea|vaya) (?:en|a) ${FILM}`, `(?:esto|eso|esta parte|esa parte) l[oa] (?:borras|cortas|borráis)`, `(?:esto|eso) no (?:va|sale|puede ir|debe ir|tiene que ir) (?:en|a) ${FILM}`,
      `no (?:(?:me|nos|lo|la) )?(?:grabes|graben|filmes|filmen|grabéis|filméis|grabe)(?: (?:${THIS}|a \\S+))?${END}`, `no (?:lo|la) (?:subas|publiques|compartas|enseñes)${END}`, `no (?:subas|publiques|compartas) ${THIS}${END}`,
      `(?<!(?<![\\p{L}])(?:no|nunca|que|él|ella|não)\\s)(?:deja|dejen|dejad|para|paren|parad) de (?:grabar|filmar)(?:me|nos|lo|la)?`, `(?:apaga|apaguen|apagad|baja|guarda|quita) (?:la|esa|tu|esta) (?:cámara|grabación)`, 'nada de cámaras',
      `(?:borra|borren|borrad|elimina|eliminen) ${THIS}${END}`, `(?:bórral[oa]|elimínal[oa])${END}`, `${ASK} (?:borrar|eliminar)(?:l[oa])?(?: ${THIS})?${END}`, `(?:corta|corten|quita|quiten|saca) (?:esta parte|esa parte|este trozo)`, `(?:corta|quita|saca|córtal[oa]|quítal[oa]|sácal[oa]|sácame|quítame)(?: ${THIS})? (?:de|del|en) ${FILM}`, `${ASK} (?:cortar|quitar) (?:esta parte|esa parte|este trozo|${THIS} (?:de|del) ${FILM})`,
      `(?:quede|queda|quedar|guárdalo|guarda esto|quedarse)(?: \\S+){0,2} entre (?:nosotros|nosotras|tú y yo|nosotros dos)${END}`, `no (?:(?:se|lo|le) ){0,2}(?:digas|cuentes|digan|cuenten|enseñes)(?: (?:esto|nada|eso))? a nadie`, `(?:esto|eso) es (?:privado|confidencial)${END}`, 'nadie (?:puede|debe|tiene que) (?:ver|oír|saber|escuchar) (?:esto|eso)', 'fuera de cámara',
      `no (?:quiero|queremos|quisiera|me gusta)(?: \\S+){0,2}? (?:que (?:me|nos|lo) (?:grabes|graben|filmes|filmen|vean|subas)|(?:salir|estar|aparecer) en ${FILM}|que (?:esto|eso)(?: \\S+)? (?:salga|aparezca|esté|se vea)|ser grabad[oa]s?)`,
    ]),
    ...loose([WHOLE('por favor|no|oye|vale|ya', 'apág(?:al[oa]|alo)|apaga eso', 'por favor|ya|ahora|vale'), WHOLE('por favor|oye|vale|esto|eso', `no (?:en|para) ${FILM}`, 'por favor|vale')]),
  ];
})();

// ---------- Italian ----------
const IT = (() => {
  const END = end('per favore|ok|okay|va bene|dai|dopo|poi|ora|adesso|più|grazie|qui|ti prego|subito');
  const IN = "(?:nel|nella|nei|nelle|in|su|sul|sui|sulla|per il|per|dal|dalla)"; const FILM = '(?:(?:tuo|vostro|nostro|mio|questo)\\s)?(?:video|film|filmato|filmino|vlog|montaggio|youtube|instagram|tiktok|facebook|internet|social|rete|storia|storie)';
  const THIS = '(?:tutto questo|questo|quello|questa parte|questo pezzo|quella parte|questo video|il video|la registrazione|questa cosa)';
  const ASK = '(?:puoi|potresti|potete|devi|dovete|bisogna|dovresti)';
  return [
    ...rules([
      `non (?:(?:lo|la|mi|ci|li|le) )?(?:mett|us|mostr|inclu|pubblic|caric|post|inser|condivid)\\S*${some(3)} ${IN} ${FILM}`, `non (?:è|era|sono|va|vanno|deve andare) (?:per il|per|nel|in|sul|su) ${FILM}(?<!non è (?:nel|in|sul|su) \\S+)`, `non (?:lo |la )?(?:voglio|vogliamo|vorrei)${some(2)} (?:nel|sul|su|in) ${FILM}`,
      `non (?:(?:mi|ci|lo|la) )?(?:film|registr|riprend)(?:are|ar[mlc][iao]|ere|er[mlc][iao]|ate|ete)(?: ${THIS})?${END}`, `non (?:pubblicar|condivider|mostrar|caricar)(?:lo|la)${END}`, `(?<!non )(?:smetti|smettila|smettete|smettetela|basta|piantala)(?: (?:di|con))?(?: le)? (?:film|registr|riprend|ripres)\\S*`, '(?:spegni|spegnete|metti via|abbassa) (?:la |quella |il |quel )(?:telecamera|videocamera|camera|registrazione|video)',
      `(?:cancella|cancellate|elimina|eliminate) ${THIS}${END}`, `(?:cancellal[oa]|eliminal[oa])${END}`, `${ASK} (?:cancellar|eliminar)(?:e|lo|la)(?: ${THIS})?${END}`, `(?:taglia|togli|tagliate) (?:questa parte|questo pezzo|quella parte)`, `(?:taglia|togli|lascia|tagliate)(?:l[oa]|mi)?(?: ${THIS})?(?: fuori)? (?:dal|dalla) ${FILM}`, `(?:questa parte|quella parte|questo pezzo|questo|quello) (?:cancellal[oa]|eliminal[oa])`, `(?:questa parte|quella parte|questo pezzo) (?:tagliala|tagliale|taglialo|toglila|toglilo)`, `${ASK} (?:tagliare|togliere) (?:questa parte|questo pezzo|quella parte)`,
      `(?:resta|resti|rimane|rimanga|restare|rimanere|tienilo|teniamolo|tieni questo)(?: \\S+){0,2}? (?:tra|fra) (?:noi due|noi|me e te|di noi)${END}`, 'non (?:(?:lo|la) )?(?:mandare|mandarl[oa]|mostrare|far vedere|dire|raccontare|dirlo|raccontarlo|ditelo|dire niente|dirlo mai|farlo vedere|mostrarlo) a nessuno', `(?:questo|questa|questa cosa) è (?:privato|privata|confidenziale|riservato|riservata)${END}`, 'nessuno (?:lo )?(?:deve|può) (?:veder|sentir|saper)(?:lo|e (?:questo|questa cosa))', 'fuori onda',
      `non (?:voglio|vogliamo|vorrei|mi piace)(?: \\S+){0,2}? (?:(?:essere|venire) (?:filmat[oaie]|ripres[oaie]|registrat[oaie])|(?:essere|comparire|apparire|finire|stare) ${IN} ${FILM}|che (?:mi|ci) (?:filmi|registri|riprenda|filmiate|riprendiate))`,
    ]),
    ...loose([WHOLE('per favore|no|ehi|ok|dai', 'spegnil[oa]|spegni (?:tutto|quello)', 'per favore|ora|adesso|dai|subito'), WHOLE('per favore|no|ehi|ok', `non (?:nel|per il) ${FILM}`, 'per favore|ok')]),
  ];
})();

// ---------- Portuguese ----------
const PT = (() => {
  const END = end('por favor|tá|ta|ok|okay|tá bom|está bem|depois|agora|já|mais|né|viu|obrigado|obrigada|aqui');
  const IN = '(?:no|na|em|nos|nas|pro|pra|para o|para a|para|ao|do|da)'; const FILM = '(?:(?:teu|seu|nosso|meu|o)\\s)?(?:vídeo|video|vídeos|filme|vlog|youtube|instagram|insta|tiktok|facebook|internet|redes sociais|redes|rede|story|stories|edição)';
  const THIS = '(?:tudo isso|isso|isto|essa parte|esta parte|esse vídeo|este vídeo|o vídeo|a gravação|esse trecho|este trecho)';
  const ASK = '(?:pode|podes|poderia|podia|tem que|tens de|tens que|precisa|deve)';
  return [
    ...rules([
      `não (?:(?:o|a|me|nos|os|as) )?(?:põe|põem|ponha|ponhas|coloque|coloca|coloques|bota|bote|mete|meta|metas|use|usa|uses|inclua|mostre|mostra|mostres|poste|posta|postes|publique|publica|suba|deixe|deixa|quero|queremos|bote)${some(3)} ${IN} ${FILM}`, `não (?:é|era|são|vai|vão) (?:para|pra|pro|para o|ir para|entrar no) ${FILM}`, `(?:isso|isto) não (?:vai|entra|pode ir) ${IN} ${FILM}`,
      `não (?:me |nos |o |a )?(?:filme|filma|filmes|filmem|grave|grava|graves|gravem) (?:isso|isto|a gente|a mim|mais)${END}`, `não (?:me|nos) (?:filme|filma|filmes|filmem|grave|grava|graves|gravem)`, `não (?:posta|poste|publica|publique|compartilha|compartilhe|partilhes) (?:isso|isto)${END}`,
      `(?<!(?<![\\p{L}])(?:não|nunca|ele|ela|que)\\s)(?:para|pare|parem|para já|pára) de (?:filmar|gravar)(?:-me)?`, '(?:desliga|desligue|desliguem|abaixa|guarda|larga) (?:a |essa |esta )(?:câmera|câmara|gravação)',
      `(?:apaga|apague|apaguem|deleta|delete|exclui|exclua) ${THIS}${END}`, `${ASK} (?:apagar|deletar|excluir) ${THIS}${END}`, `(?:corta|corte|tira|tire|cortem) (?:essa parte|esta parte|esse trecho|este trecho)`, `(?:corta|corte|tira|tire)(?: (?:isso|isto|me))? (?:do|da|na) ${FILM}`, `${ASK} (?:cortar|tirar) (?:essa parte|esta parte|esse trecho|(?:isso|isto) (?:do|da) ${FILM})`,
      `(?:fica|fique|ficar|guarda isso|guarda isto)(?: \\S+){0,2}? (?:entre (?:nós dois|nós|a gente)|só entre nós)${END}`, `não (?:conta|conte|contes|diga|digas|fala|fale|mostra|mostre)(?: (?:isso|isto|nada))? (?:a|para|pra) ningu[ée]m`, `(?:isso|isto) é (?:privado|particular|confidencial)${END}`, 'ningu[ée]m (?:pode|deve) (?:ver|ouvir|saber) (?:isso|isto|disso|disto)',
      `não (?:quero|queremos|queria|gosto)(?: \\S+){0,2}? (?:(?:aparecer|estar|sair|entrar) ${IN} ${FILM}|ser (?:filmad[oa]s?|gravad[oa]s?)|que (?:isso|isto) (?:apareça|saia|vá|entre)|que me (?:filme|filmes|filmem|grave|gravem))`,
    ]),
    ...loose([WHOLE('por favor|não|ei|ok|agora', 'desliga (?:isso|isto)|desligue isso', 'por favor|agora|já'), WHOLE('por favor|ei|gente', 'não (?:filme|filma|filmes|grave)', 'por favor|tá'), WHOLE('por favor|isso|isto', `não (?:no|para o|pro) ${FILM}`, 'por favor')]),
  ];
})();

// ---------- Japanese, Korean, Chinese ----------
const JA = loose([
  '(?:動画|ビデオ|映像|映画|ブログ|ユーチューブ|youtube|インスタ|ネット|sns|ストーリー|ティックトック)(?:に|には|で|では|へ|とか)?.{0,6}?(?:入れない|使わない|載せない|のせない|上げない|あげない|出さない|流さない|見せない|アップしない|残さない|入れちゃだめ|使っちゃだめ)(?:で|でね|でよ|ください|でください|ように)?(?=[。、！？!?…\\s]|$|で)',
  '(?:今の|さっきの|ここ|この部分|この動画|この場面)(?:は|を|も)?.{0,4}?(?:使わないで|載せないで|出さないで|公開しないで|投稿しないで|消して|消しといて|削除して|カットして|切って|編集で)(?!しまった|しまい|た|る)',
  '(?:公開|投稿|アップ)しないで', '(?:撮ら|撮影し|録画し|録音し|映さ|写さ|録ら)ないで(?:ね|よ|ください|くださいね|って|ほしい|くれ)?(?=[。、！？!?…\\s]|$)', '(?:撮るな|撮影禁止|録画禁止)', '(?:カメラ|録画|撮影|ビデオ)(?:を|は)?(?:もう)?(?:止めて|とめて|切って|消して|やめて|しまって)', '(?:撮る|録る|撮影する|録画する)の(?:を|は)?(?:もう)?やめて',
  '^(?:それ|これ)(?:は|を)?(?:消して|削除して)(?:ね|よ|ください|おいて)?[。！!]?$', 'ここだけの話', '(?:内緒|秘密)(?:に(?:して|しといて)|だよ|だから|ね|で)', 'オフレコ', '誰にも(?:言わ|見せ|話さ)ないで', '(?:動画|ビデオ|カメラ|映像|ネット)に.{0,3}?(?:映り|写り|うつり|出|載り|入り)たくない', '(?:撮られ|映され|映り)たくない', '(?:動画|ビデオ)用じゃない',
]);
const KO = loose([
  '(?:영상|동영상|비디오|영화|유튜브|인스타(?:그램)?|인터넷|브이로그|틱톡|스토리)(?:에|에는|에다|에다가|로)?\\s*.{0,8}?(?:넣지|쓰지|올리지|내보내지|보여\\s*주지|사용하지|나오게\\s*하지|나가게\\s*하지)\\s*(?:마|말)', '(?:영상|동영상|비디오|유튜브|편집)(?:에서|에선|할\\s*때)?\\s*.{0,6}?(?:빼|지워|잘라)\\s*(?:줘|주세요|줄래|라)',
  '(?:찍지|촬영하지|녹화하지|녹음하지)\\s*(?:마|말)', '(?:촬영|녹화)\\s*금지', '그만\\s*(?:찍어|찍으세요|찍자|찍어라|촬영)', '카메라\\s*(?:좀\\s*|를\\s*)?(?:꺼|끄|치워|내려)', '녹화\\s*(?:좀\\s*|를\\s*)?(?:꺼|끄|중지|멈춰)',
  '(?:방금|아까)\\s*(?:거|것|건|한\\s*말|찍은\\s*거)?(?:은|는|을|를)?\\s*.{0,3}?(?:지워|삭제해|편집해|빼|잘라)', '(?:이|그)\\s*(?:부분|장면|영상)(?:은|는|을|를)?\\s*.{0,4}?(?:지워|삭제해|편집해|잘라|빼|쓰지\\s*마)', '^\\s*(?:이거|그거|저거)\\s*(?:좀\\s*)?(?:지워|삭제해)\\s*(?:줘|주세요|라|요)?[.!]?\\s*$',
  '우리끼리(?:만)?\\s*(?:얘기|이야기|비밀|하는|알고)', '비밀(?:이야|이에요|로\\s*해|로\\s*하자)', '아무(?:한테도|에게도)\\s*(?:말하지|보여\\s*주지|얘기하지)\\s*(?:마|말)', '오프\\s*더\\s*레코드', '(?:찍히기|나오기)\\s*싫', '(?:영상|화면|카메라)에\\s*(?:안\\s*나오고|나오고\\s*싶지\\s*않)', '(?:영상|유튜브)\\s*용(?:이)?\\s*아니',
]);
const ZH = (() => {
  const NO = '(?:千万别|千萬別|千万不要|千萬不要|别|別|不要|不能|不许|不許|不准|不可以|请勿|請勿|勿|唔好|唔准)'; const FILM = '(?:视频|視頻|影片|片子|片里|片裡|电影|電影|网上|網上|网络|網路|抖音|油管|微博|朋友圈|youtube|vlog|短片|录像|錄影)'; const END = '(?=[。，！？!?,.\u2026\\s]|$|了|啦|好吗|好嗎|好不好|嘛|哦|喔|啊|吧)';
  return loose([
    `${NO}再?(?:把)?.{0,6}?(?:放|剪|弄|发|發|传|傳|上传|上傳|用|加|写|寫|播|摆|擺)(?:到|进|進|在|上|入)?(?:去)?.{0,4}?${FILM}`, `(?<!(?:在|能|会|會))不(?:要)?(?:放|进|進|用在).{0,3}?${FILM}`, `不是(?:给|給|为|為|拍)?.{0,2}?${FILM}(?:用)?的`,
    `(?:别|別|不要|不许|不許|不准|唔好|停止|请勿|請勿)再?(?:录|錄|拍|录像|錄影|录音|錄音|拍摄|拍攝)(?:我们|我們|我|这个|這個|这段|這段|这里|這裡)?${END}`,
    '(?<!我(?:已经|已經)?把)(?:这个|這個|这段|這段|那段|那个视频|刚才(?:那段|的)?|剛才(?:那段|的)?|刚刚那段)(?:给|給|都|视频|影片)?(?:我)?(?:删|刪|剪掉|去掉)', '(?<!我(?:已经|已經)?把.{0,4})(?:删|刪)(?:掉|了|除)?(?:这段|這段|那段|这个|這個|那个|那個|它)', '^(?:快|请|請|把它|给我)?(?:删|刪)(?:掉|了|除)(?:吧|它)?[。！!]?$',
    '(?:关|關)(?:掉|上|了)?(?:相机|相機|摄像机|攝影機|摄像头|攝像頭|镜头|鏡頭|录像|錄影|录音)', '(?<!别忘了|別忘了)(?:相机|相機|摄像机|攝影機|摄像头|攝像頭|镜头|鏡頭)(?:给我|給我)?(?:关|關)(?:掉|了|上)?',
    `${NO}(?:跟|和|告诉|告訴|對|对|让|讓|给|給)(?:任何人|别人|別人|其他人)(?:说|說|講|讲|看|知道)?`, '(?:只有|就)?(?:我们|我們|咱们|咱們|咱|你我)(?:俩|倆|两个|兩個|之间|之間)?(?:知道就好|之间的秘密|之間的秘密)', '(?:保密|不要外传|不要外傳|别外传|別外傳|不公开|不公開)', `(?:不想|不愿意|不願意|不要)(?:出现在|出現在|上|被拍|被录|被錄|入)(?:进|進|到|了)?(?:${FILM}|镜头|鏡頭|镜|鏡)?(?:里|裡|中)?${END}`,
  ]);
})();
const RULES = [...EN, ...DE, ...FR, ...ES, ...IT, ...PT, ...JA, ...KO, ...ZH];

// As a recogniser may write it: one kind of apostrophe, one kind of space.
const plain = (text) => String(text ?? '').normalize('NFC').replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/[\u00ab\u00bb\u201c\u201d"\u00bf\u00a1]/g, '').replace(/\s+/g, ' ').trim();

export function asksToStayOut(text) {
  const s = plain(text);
  return !!s && RULES.some((r) => r.test(s));
}
