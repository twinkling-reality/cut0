// What people say on camera, for the reading of src/asks-out-words.mjs: that something stays out of the video, and what
// sounds like it and is not. All made up. FIRST were written before the rules, and the rules were made with them at hand.
// SECOND and THIRD were written after the rules, and the rules were widened with each only once they had been tried on it:
// at that first try 81 of their 111 requests were found, and none of their 166 harmless sentences was taken for one.
export const FIRST = {
  asks: {
    en: [
      'Do not put this in the video, okay?', "Don't put that in the video.", 'Please do not use this in the film.', "Don't film this.", "Don't film me, I look terrible.", 'Can you stop filming, please?', 'Stop recording.', 'This is not for the video.',
      'Not for the video, please.', 'Delete that.', 'Can you delete this later?', 'Please delete it.', "Let's keep this between us.", 'This stays between you and me.', 'Turn it off.', 'Turn the camera off, please.', 'Hey, turn that off!', 'Switch the camera off.',
      "I don't want to be in the video.", "I do not want this on YouTube.", "Don't post this, please.", "Don't you dare put this online.", 'Cut this part out.', 'You have to cut that out of the video.', 'Leave me out of the film.', 'That is off the record.',
      "I'd rather not be filmed.", 'No one can ever see this.', "Don't show this to anyone.", 'Edit that out, please.', 'This is private, okay?', "You can't put this in the movie.", 'Put the camera away.', "Don't tell anyone I said that.", 'We are not putting this in the video.',
    ],
    de: ['Das bitte nicht ins Video.', 'Tu das nicht in den Film, okay?', 'Film mich nicht.', 'Bitte nicht filmen.', 'Hör auf zu filmen!', 'Lösch das bitte.', 'Das bleibt unter uns.', 'Mach die Kamera aus.', 'Das ist nicht für das Video.', 'Schneid das bitte raus.', 'Ich will das nicht im Video haben.', 'Kannst du das später löschen?', 'Mach das aus!'],
    fr: ['Ne mets pas ça dans la vidéo.', 'Ne filme pas ça.', 'Arrête de filmer !', 'Efface ça, s\'il te plaît.', 'Ça reste entre nous.', 'C\'est pas pour la vidéo.', 'Éteins la caméra.', 'Je ne veux pas être dans le film.', 'Tu peux couper cette partie ?', 'Me filme pas.'],
    es: ['No pongas esto en el vídeo.', 'No grabes esto.', 'Deja de grabar.', 'Borra eso, por favor.', 'Que esto quede entre nosotros.', 'Esto no es para el video.', 'Apaga la cámara.', 'No quiero salir en el vídeo.', 'No lo subas a internet.', 'Corta esta parte.'],
    it: ['Non metterlo nel video.', 'Non mi filmare.', 'Smettila di filmare.', 'Cancella questo, per favore.', 'Resta tra noi.', 'Questo non è per il video.', 'Spegni la telecamera.', 'Non voglio essere nel video.'],
    pt: ['Não coloca isso no vídeo.', 'Não filma isso.', 'Para de gravar.', 'Apaga isso, por favor.', 'Isso fica entre nós.', 'Isto não é para o vídeo.', 'Desliga a câmera.', 'Não quero aparecer no vídeo.'],
    ja: ['これ動画に入れないでね。', '撮らないで。', 'カメラ止めて。', '今の消して。', 'ここだけの話ね。', '動画に映りたくない。'],
    ko: ['이거 영상에 넣지 마.', '찍지 마세요.', '카메라 꺼 줘.', '방금 거 지워 줘.', '우리끼리 비밀이야.', '이건 유튜브에 올리지 마.'],
    zh: ['别把这个放到视频里。', '不要拍我。', '把相机关掉。', '这段删掉吧。', '不要告訴別人。', '我不想出现在视频里。', '别拍了。'],
  },
  harmless: {
    en: [
      "Don't put it in the water.", 'Do not forget the video.', "Don't put your feet in the lake.", 'Did you put it in the video?', 'Put this in the video!', 'You have to put that in the film.', "Don't stop filming!", "Don't forget to film this.", 'Are you filming this?', 'Is it on?', 'Okay, is it on?',
      'I am filming you.', 'This is for the video.', "Why don't you put this in the video?", 'Turn it around.', 'Turn left at the lights.', 'Turn off at the next exit.', 'Can you turn the music off?', 'Turn the light off when you leave.', 'Keep the ball between us.', 'There is a wall between us and the sea.', 'Do not touch that, it is hot.',
      "Don't leave me here.", 'Leave it there.', 'Cut the bread, please.', 'Cut that out, you two!', 'Take it out of the oven.', "Don't tell me it is raining again.", 'Do not worry about the camera.', "Don't look at the camera.", 'I did not film it.', "If you don't film it, nobody will believe us.", 'I deleted it yesterday.', "Don't delete that!", 'Did you delete it?',
      "I don't want to go in the water.", 'I do not want this soup.', 'We watched it on YouTube.', 'He is not in the video.', "It isn't for sale.", 'This is private property.', 'I love this film.', 'Do not run!', 'No, no, no.', 'Do not use that knife.', "Don't share it, it is yours.", 'Never put the phone in your back pocket.', 'You can see it in the film later.', 'Stop it!', 'Stop the car.',
      'When it falls down, you just run again.', 'I am so tired of this stupid kite.', 'Um, I do not really know what to say.', 'Hold it still, please.', 'Can I get up now?', 'Nobody saw it.', 'No one can see us from here.', 'Can everybody see this?', "You don't have to film everything.", 'We should film this again.', 'The camera was off.', 'Take the camera with you.',
    ],
    de: ['Tu das nicht ins Wasser.', 'Vergiss das Video nicht.', 'Das muss ins Video!', 'Hör nicht auf zu filmen!', 'Filmst du das?', 'Mach das Licht aus.', 'Der See liegt unter uns.', 'Ich habe es nicht gefilmt.', 'Lass das!', 'Lösch das Feuer.', 'Nicht schneller!', 'Das ist nicht mein Hut.'],
    fr: ['Ne mets pas ça dans l\'eau.', 'N\'oublie pas la vidéo.', 'N\'arrête pas de filmer !', 'Tu filmes ça ?', 'Il n\'est pas dans la vidéo.', 'Coupe le pain.', 'Éteins la lumière.', 'Il y a un mur entre nous et la mer.', 'Ne cours pas !', 'Mets ça dans la vidéo !'],
    es: ['No lo pongas en el agua.', 'No te olvides del vídeo.', 'No dejes de grabar.', '¿Estás grabando esto?', 'Apaga la luz.', 'No corras.', 'Pon esto en el vídeo.', 'No está en el vídeo.', 'Hay un muro entre nosotros y el mar.', 'Corta el pan.'],
    it: ['Non metterlo in acqua.', 'Non dimenticare il video.', 'Non smettere di filmare!', 'Stai filmando?', 'Spegni la luce.', 'Non correre.', 'Mettilo nel video!', 'Taglia il pane.'],
    pt: ['Não coloca isso na água.', 'Não esquece o vídeo.', 'Não para de filmar!', 'Você está filmando?', 'Apaga a luz.', 'Não corre.', 'Coloca isso no vídeo!', 'Corta o pão.'],
    ja: ['水に入れないで。', '動画撮ってる?', '電気消して。', '写真を撮らないで帰った。', 'これ動画に入れてね。', '忘れないで。'],
    ko: ['물에 넣지 마.', '지금 찍고 있어?', '불 꺼 줘.', '뛰지 마.', '이거 영상에 꼭 넣어.', '잊지 마.'],
    zh: ['别放到水里。', '你在拍吗?', '把灯关掉。', '不要跑。', '一定要放到视频里。', '别忘了相机。'],
  },
};
export const SECOND = {
  asks: {
    en: [
      'Oh God, please tell me this is not going in the video.', 'Can we leave this bit out, please?', 'You are not allowed to use that, I look awful.', 'Promise me you will not put that on Instagram.', 'Could you please not film me while I eat?', 'No, seriously, stop filming me.', 'Is that thing on? Turn it off.', 'Between us, okay? Nobody hears about this.',
      'I do not want Mum to see this.', 'Whatever you do, do not show this to Dad.', 'We can cut this later, right?', 'Do not record this, please.', 'I do not want my face in the film.', 'Please take me out of the video.', "Hey, that's not for the vlog.", 'Do not include this part.', 'You will delete that, right?', 'This does not go in the video.',
      'Keep that one out of the movie, please.', 'Okay, camera off now.', 'Please leave my daughter out of the video.', "I'm serious, don't upload that.", 'Just between us, I never liked that kite.', 'Erase that last part, please.', 'Can you not put this online?',
    ],
    de: ['Bitte zeig das niemandem.', 'Das kommt aber nicht ins Video, oder?', 'Hör bitte auf, mich zu filmen.', 'Das kannst du nachher rausschneiden.', 'Mach mal die Kamera weg.', 'Nimm mich bitte nicht auf.', 'Das ist nur für uns, ja?', 'Nicht auf YouTube stellen, bitte.'],
    fr: ['Tu ne vas pas mettre ça dans le film, hein ?', 'Coupe la caméra, s\'il te plaît.', 'Tu effaceras ça après.', 'Pas dans la vidéo, s\'il te plaît.', 'Ne montre ça à personne.', 'Arrête de me filmer.', 'Je ne veux pas que ça soit sur internet.'],
    es: ['Esto no lo pongas en la película, ¿vale?', 'No me grabes, por favor.', 'Para de grabar un momento.', 'Eso lo borras después.', 'No le enseñes esto a nadie.', 'Esto queda entre tú y yo.', 'Que no salga en el vídeo.'],
    it: ['Questo non lo mettere nel film, ok?', 'Non riprendermi, dai.', 'Questa parte tagliala.', 'Spegni quella telecamera.', 'Non lo mandare a nessuno.', 'Che resti tra di noi.'],
    pt: ['Não põe isso no filme, tá?', 'Não me filma agora.', 'Depois você apaga isso.', 'Isso não vai para a internet.', 'Desliga isso.', 'Que fique só entre nós.'],
    ja: ['ここは使わないでください。', 'ビデオ止めてよ。', 'ネットに上げないでね。', '恥ずかしいから撮らないで。'],
    ko: ['나 찍지 마.', '이 부분은 빼 줘.', '인터넷에 올리지 마세요.', '이건 우리끼리 얘기야.'],
    zh: ['这个别发到网上。', '别录了。', '把刚才那段删了吧。', '不要把我放进影片。'],
  },
  harmless: {
    en: [
      'Do not put sand in the bag.', 'You should put this in the video, it is funny.', 'I will not go in there.', 'The video is on the table.', 'Please keep the dog out of the boat.', 'I keep it in my pocket.', 'Do you want to be in the video?', 'I want to be in the film too!', 'Let us film it one more time.', 'Keep filming, keep filming!', 'Never stop recording, whatever happens.', 'Is the camera on?',
      'I turned the camera off by mistake.', 'The battery is dead, it will not turn on.', 'Turn off the engine, please.', 'Turn it up!', 'Do not turn it off!', 'We will cut the cake at four.', 'Cut the rope!', 'Can you cut this in half?', 'Leave the door open.', 'Leave me alone, I am reading.', 'What did you leave out?', 'Take that off, it is wet.', 'Put it away, we are eating.', 'Put the camera on the table.',
      'Do not show me the end of the film.', 'Do not tell me the ending.', 'Tell everybody that dinner is ready.', 'There is nothing between them.', 'Come and stand between us.', 'It is a private beach.', 'Do not use that door.', 'Do not use the red one, it is broken.', 'I cannot use this, my hands are wet.', 'Do not film into the sun.', 'Film it from the other side.', 'The film starts at eight.', 'Did you see the new movie?',
      'Not in the water, on the towel!', 'Not for me, thank you.', 'Not today.', 'It is not for the baby.', 'No cake for you.', 'I am not going in the water.', 'I do not want to go home.', 'Everyone can see it from here.', 'Nobody can hear you out there.', 'He never talks about it.', 'Do not post the letter yet, the stamp is missing.', 'Delete the old ones first, then there is room.', 'I lost the last clip.', 'Hold this part, please.',
    ],
    de: ['Stell das nicht auf den Tisch.', 'Das kommt noch in den Film.', 'Mach die Tür zu.', 'Mach das Radio aus.', 'Zeig mal das Video.', 'Er filmt nicht gern.', 'Das wird ein schöner Film.', 'Nimm das Messer nicht.'],
    fr: ['Ne mets pas tes pieds dans l\'eau.', 'Mets la musique plus fort.', 'On filme encore une fois ?', 'Ne pose pas ça sur la table.', 'Arrête la voiture.', 'C\'est pas pour toi.', 'Coupe le moteur.'],
    es: ['No pongas los pies en la mesa.', 'Graba otra vez.', 'Para el coche.', 'Apaga el motor.', 'Esto no es para ti.', 'No te metas en el agua.', 'Borra la pizarra.'],
    it: ['Non mettere i piedi sul tavolo.', 'Filma ancora una volta.', 'Ferma la macchina.', 'Spegni il motore.', 'Questo non è per te.', 'Non entrare in acqua.'],
    pt: ['Não põe os pés na mesa.', 'Filma mais uma vez.', 'Para o carro.', 'Desliga o motor.', 'Isso não é para você.', 'Não entra na água.'],
    ja: ['テーブルに置かないで。', 'もう一回撮って。', '音楽止めて。', '触らないで。'],
    ko: ['만지지 마.', '한 번 더 찍어.', '음악 꺼 줘.', '이거 누구 거야?'],
    zh: ['别碰。', '再拍一次。', '把音乐关掉。', '这不是给你的。'],
  },
};
export const THIRD = {
  asks: {
    en: [
      'That had better not end up in your film.', 'You will cut that, yes?', 'Not on camera, please.', 'Please, no video of this.', 'If this ends up on YouTube I will kill you.', 'Do not keep this one, okay?', 'I look awful, delete it.', 'Could you switch the camera off for a moment?', 'Please do not put my kids on the internet.',
      "Don't put any of this in the film.", 'You never saw this, and neither did the camera.', 'Let us not have this in the movie.', 'Hey! No filming in here.', 'We should not put that in the video.', 'Do not film her, she does not like it.', 'This stays off the internet, please.', 'Nobody must see this.', 'Leave that bit out of the video.',
    ],
    de: ['Das will ich aber nicht im Film sehen.', 'Bitte nicht auf Instagram posten.', 'Kamera aus!', 'Behalt das bitte für dich.', 'Das löschst du aber wieder.'], fr: ['Mets pas ça sur Instagram.', 'Ça, tu le coupes au montage.', 'Garde ça pour toi.', 'Éteins cette caméra.'],
    es: ['No me filmes.', 'Esto no lo subas a Instagram.', 'Bórralo, por favor.'], it: ['Non mettere questa cosa nel video.', 'Cancellalo subito.'], pt: ['Não grava a gente.', 'Apaga esse vídeo.'], ja: ['この部分は使わないでね。', '録画止めて。'], ko: ['영상에서 빼 줘.', '녹화 꺼 줘.'], zh: ['千万别发朋友圈。', '这段不要剪进片子里。'],
  },
  harmless: {
    en: [
      'Please do not put your fingers on the lens.', 'Do not put it there, it will fall.', 'Do not lose the camera.', 'Can you film me from over there?', 'Film me, film me!', 'The film is about two brothers.', 'I put it in the bag.', 'It goes in the box, not in the bag.', 'Do not sit on that, it is wet.', 'That is not mine.', 'That is not for sale either.', 'Take this with you.', 'Take the kids out of the car.',
      'Turn off the tap.', 'Turn the camera around.', 'Turn the camera on!', 'I want this in the video.', 'This has to be in the film.', 'You must not run by the pool.', 'I never film anything.', 'We never put sugar in it.', 'Do not let him fall.', 'Do not let go of the rope!', 'Keep it still.', 'Keep this for later.', 'Cut the string here.', 'Stop pushing!', 'Stop the music.', 'No, not like this.', 'The recording starts now.',
      'She does not want any soup.', 'We do not want to be late.', 'I do not like the rain.', 'Nobody wants this one.', 'It is between the two trees.', 'Tell no lies.', 'Show me the video.', 'Show it to everyone!', 'Do not forget the camera.', 'Is this your story?',
    ],
    de: ['Leg das nicht in die Sonne.', 'Das ist nicht für Kinder.', 'Ist die Kamera an?', 'Nicht ins Wasser springen!', 'Unter uns liegt das Tal.', 'Mach den Herd aus.'], fr: ['Ne touche pas à ça.', 'La caméra est là.', 'Range tes affaires.', 'Ne le mets pas dans le sac.'],
    es: ['No toques eso.', 'La cámara está ahí.', 'No me esperes.', 'Quita el plato.'], it: ['Non toccare quello.', 'Dov\'è la telecamera?', 'Lascia stare.'], pt: ['Não toca nisso.', 'Cadê a câmera?'], ja: ['窓を閉めて。', '走らないで。', 'カメラどこ?'], ko: ['문 닫아 줘.', '카메라 어디 있어?'], zh: ['别跑。', '相机在哪里?', '不要放糖。'],
  },
};
