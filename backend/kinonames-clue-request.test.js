const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('./kinonames');
const catalog = Array.from({length:30}, (_, i) => ({id:`hero-${i}`, name:`Герой ${i}`}));
function setup(count=3, clues=9, variant='coop') {
  const players=Array.from({length:count}, (_,i)=>({id:`p${i}`, connected:true}));
  const assignments=Object.fromEntries(players.map((p,i)=>[p.id,{team:variant==='coop'||i<2?'blue':'red',leader:i===0||variant==='competitive'&&i===2}]));
  const state=K.startGame({players,settings:{variant,coop:{clues}},assignments,catalog,now:1000,rng:()=>.42});
  const actor=Object.keys(state.roles).find(id=>state.roles[id].leader&&state.roles[id].team===state.activeTeam);
  const action=(id, input, now=1200)=>K.act(state,id,{gameId:state.gameId,turnId:state.turnId,...input},players,now);
  action(actor,{type:'clue',word:'Космос',count:3},1100);
  return {state,players,action};
}
test('cooperative clue request requires every guesser and full3s; no extra clue is consumed by request',()=>{
  const {state:s,players:ps,action:a}=setup();
  a('p1',{type:'request_clue'});
  assert.equal(s.phase,'guess'); assert.equal(s.clueRequestConfirmation,null);
  a('p2',{type:'request_clue'},1500);
  assert.equal(s.clueRequestConfirmation.deadline,4500);
  const view=K.publicView(s,'p1',ps);
  assert.deepEqual(view.clueRequestVotes,{p1:true,p2:true});
  assert.deepEqual(view.clueRequestConfirmation,{deadline:4500});
  assert.equal('roster' in view.clueRequestConfirmation,false);
  K.tick(s,ps,4499); assert.equal(s.phase,'guess');
  K.tick(s,ps,4500); assert.equal(s.phase,'clue'); assert.equal(s.turnId,2);
  assert.equal(s.remainingClues,8); assert.equal(s.history.length,1);
  assert.equal(s.clueRequestConfirmation,null); assert.deepEqual({...s.clueRequestVotes},{});
  K.tick(s,ps,7500); assert.equal(s.turnId,2);
});
test('repeated affirmative packets are idempotent; cancellation resets complete confirmation',()=>{
  const {state:s,players:ps,action:a}=setup();
  a('p1',{type:'request_clue'}); a('p2',{type:'request_clue'});
  a('p2',{type:'request_clue',selected:true},2000);
  assert.equal(s.clueRequestConfirmation.deadline,4200);
  a('p2',{type:'request_clue',selected:false},4199);
  assert.equal(s.clueRequestConfirmation,null); K.tick(s,ps,5000); assert.equal(s.phase,'guess');
  a('p2',{type:'request_clue'},5100); assert.equal(s.clueRequestConfirmation.deadline,8100);
});
test('card choice and clue request are exclusive and cancel the opposite confirmation',()=>{
  const {state:s,action:a}=setup(); const card=s.board.find(c=>c.color==='neutral');
  a('p1',{type:'vote',cardId:card.id}); a('p2',{type:'vote',cardId:card.id});
  assert.ok(s.confirmation);
  a('p1',{type:'request_clue'},1500);
  assert.equal(s.votes.p1,undefined); assert.equal(s.confirmation,null);
  a('p2',{type:'request_clue'},1600); assert.ok(s.clueRequestConfirmation);
  a('p1',{type:'vote',cardId:card.id},2000);
  assert.equal(s.clueRequestVotes.p1,undefined); assert.equal(s.clueRequestConfirmation,null);
  assert.equal(card.revealed,false);
});
test('disconnect and reconnect recompute quorum and reset3s; zero voters cannot confirm',()=>{
  const {state:s,players:ps,action:a}=setup();
  a('p1',{type:'request_clue'});
  ps[2].connected=false; K.tick(s,ps,1500); assert.equal(s.clueRequestConfirmation.deadline,4500);
  ps[2].connected=true; K.tick(s,ps,4499); assert.equal(s.clueRequestConfirmation,null);
  a('p2',{type:'request_clue'},4600); assert.equal(s.clueRequestConfirmation.deadline,7600);
  ps[1].connected=false; ps[2].connected=false; K.tick(s,ps,7600);
  assert.equal(s.clueRequestConfirmation,null); assert.equal(s.phase,'guess');
  assert.deepEqual({...s.clueRequestVotes},{});
});
test('leader, unknown/disconnected members, competitive mode and exhausted hints reject requests',()=>{
  const x=setup();
  assert.throws(()=>x.action('p0',{type:'request_clue'}),/нельзя/);
  assert.throws(()=>x.action('outsider',{type:'request_clue'}),/не подключён/);
  assert.throws(()=>x.action('p1',{type:'request_clue',selected:'true'}),/Некорректный/);
  x.players[1].connected=false;
  assert.throws(()=>x.action('p1',{type:'request_clue'}),/не подключён/);
  const y=setup(2,1); assert.throws(()=>y.action('p1',{type:'request_clue'}),/закончились/);
  const z=setup(4,9,'competitive');
  const member=Object.keys(z.state.roles).find(id=>!z.state.roles[id].leader&&z.state.roles[id].team===z.state.activeTeam);
  assert.throws(()=>z.action(member,{type:'request_clue'}),/нельзя/);
});
test('old snapshots without request fields remain usable; role changes clear pending requests',()=>{
  const {state:s,players:ps,action:a}=setup();
  delete s.clueRequestVotes; delete s.clueRequestConfirmation;
  a('p1',{type:'request_clue'}); a('p2',{type:'request_clue'});
  assert.ok(s.clueRequestConfirmation);
  K.changeRole(s,'p0','blue',false,ps,1300);
  assert.deepEqual({...s.clueRequestVotes},{}); assert.equal(s.clueRequestConfirmation,null);
});
