/* PERGUNTAS PROVISÓRIAS: servem só para experimentar o jogo.
 * A lista definitiva, sobre Unhais da Serra e a Serra da Estrela, substitui este ficheiro.
 *
 * Formato: {id, q, options:[4 textos diferentes], answer: índice (0-3) da certa, info}
 * - O id tem de ser único e não deve mudar.
 * - O banco pode ter qualquer tamanho a partir de 10 perguntas.
 * - A ordem das opções aqui não interessa: o jogo baralha-as em cada partida.
 * - Muda QUESTIONS_VERSION (até 12 caracteres) quando mudares a lista. Fica gravada em cada pontuação.
 */
window.QUESTIONS_VERSION = "provisorio-1";
window.QUESTIONS = [
  { id: "p01", q: "Qual é a serra mais alta de Portugal continental?", options: ["Serra da Estrela", "Serra do Gerês", "Serra de Monchique", "Serra de Sintra"], answer: 0, info: "O ponto mais alto da Serra da Estrela fica a 1993 metros." },
  { id: "p02", q: "Qual é o ponto mais alto de todo o território português?", options: ["Montanha do Pico", "Torre", "Pico Ruivo", "Fóia"], answer: 0, info: "O Pico, nos Açores, tem 2351 metros." },
  { id: "p03", q: "Qual destes rios nasce na Serra da Estrela?", options: ["Mondego", "Tejo", "Douro", "Guadiana"], answer: 0, info: "O Mondego passa por Coimbra e chega ao mar na Figueira da Foz." },
  { id: "p04", q: "De que árvore se tira a cortiça?", options: ["Sobreiro", "Castanheiro", "Pinheiro-bravo", "Oliveira"], answer: 0, info: "A casca do sobreiro volta a crescer depois de cada descortiçamento." },
  { id: "p05", q: "Com que leite se faz o queijo Serra da Estrela?", options: ["Ovelha", "Vaca", "Cabra", "Búfala"], answer: 0, info: "O leite é coalhado com flor de cardo." },
  { id: "p06", q: "Que moeda se usava em Portugal antes do euro?", options: ["Escudo", "Peseta", "Lira", "Franco"], answer: 0, info: "As notas e moedas de euro chegaram em janeiro de 2002." },
  { id: "p07", q: "Quantas patas tem um inseto?", options: ["Seis", "Quatro", "Oito", "Dez"], answer: 0, info: "As aranhas têm oito patas, por isso não são insetos." },
  { id: "p08", q: "Que gás retiram as plantas do ar para fazer a fotossíntese?", options: ["Dióxido de carbono", "Azoto", "Hélio", "Metano"], answer: 0, info: "Com luz, água e dióxido de carbono, a planta produz açúcares e liberta oxigénio." },
  { id: "p09", q: "Em que ano foi a Revolução dos Cravos?", options: ["1974", "1910", "1964", "1986"], answer: 0, info: "Foi a 25 de Abril, hoje o Dia da Liberdade." },
  { id: "p10", q: "Quem escreveu «Os Lusíadas»?", options: ["Luís de Camões", "Fernando Pessoa", "Eça de Queirós", "Gil Vicente"], answer: 0, info: "O poema foi publicado em 1572." },
  { id: "p11", q: "O que acontece à água a ferver quando subimos uma montanha?", options: ["Ferve a uma temperatura mais baixa", "Ferve a uma temperatura mais alta", "Ferve sempre a 100 °C", "Deixa de poder ferver"], answer: 0, info: "Quanto menor é a pressão do ar, menos calor é preciso para a água ferver." },
  { id: "p12", q: "Qual destas ilhas pertence aos Açores?", options: ["São Miguel", "Porto Santo", "Madeira", "Berlenga Grande"], answer: 0, info: "São Miguel é a maior das nove ilhas dos Açores." },
  { id: "p13", q: "Que rio passa entre o Porto e Vila Nova de Gaia?", options: ["Douro", "Minho", "Lima", "Sado"], answer: 0, info: "O Douro nasce em Espanha e chega ao mar junto ao Porto." },
  { id: "p14", q: "Qual destes mamíferos consegue mesmo voar?", options: ["Morcego", "Esquilo", "Doninha", "Ouriço-cacheiro"], answer: 0, info: "As asas do morcego são pele esticada entre os dedos muito compridos." },
  { id: "p15", q: "Que tipo de rocha é o granito?", options: ["Magmática", "Sedimentar", "Metamórfica", "Vegetal"], answer: 0, info: "O granito forma-se quando o magma arrefece devagar no interior da Terra." },
  { id: "p16", q: "O que recolhem as abelhas das flores para fazer mel?", options: ["Néctar", "Resina", "Orvalho", "Seiva"], answer: 0, info: "Ao irem de flor em flor, as abelhas também transportam pólen." },
  { id: "p17", q: "Qual é o planeta mais próximo do Sol?", options: ["Mercúrio", "Vénus", "Marte", "Terra"], answer: 0, info: "Mercúrio dá uma volta ao Sol em cerca de 88 dias." },
  { id: "p18", q: "Qual é o ponto mais ocidental da Europa continental?", options: ["Cabo da Roca", "Cabo de São Vicente", "Cabo Espichel", "Cabo Carvoeiro"], answer: 0, info: "O Cabo da Roca fica no concelho de Sintra." },
  { id: "p19", q: "Qual é a presa principal do lince-ibérico?", options: ["Coelho-bravo", "Javali", "Truta", "Perdiz"], answer: 0, info: "Sem coelhos-bravos, o lince-ibérico dificilmente sobrevive." },
  { id: "p20", q: "Para onde aponta a agulha de uma bússola?", options: ["Norte magnético", "Nascer do sol", "Mar mais próximo", "Ponto mais alto"], answer: 0, info: "O norte magnético não coincide exatamente com o norte geográfico." }
];
