const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('./kinonames');
const rooms = require('./kinonames-room');

function fixture() {
  const players = Array.from({length:4}, (_,i)=>({id:`p${i}`,socketId:`s${i}`,connected:true}));
  const settings = K.normalizeSettings({variant:'competitive',competitive:{guessSeconds:5}});
  const assignments = K.defaultAssignments(players,settings);
  const game = K.startGame({players,settings,assignments,catalog:Array.from({length:30},(_,i)=>({id:`c${i}`,name:`Hero ${i}`}))});
  game.phase='finished';game.winner='blue';
  const waiting = {id:'p4',socketId:'s4',connected:true,waiting:true};
  const room = {id:'ABC123',mode:'kinonames',state:'game_over',host:'p0',creatorId:'p1',players,waitingPlayers:[waiting],kinonames:{settings,assignments,game}};
  const emitted=[];let cleared=0;
  const adapter = rooms({lobbies:new Map([[room.id,room]]),emit:(...args)=>emitted.push(args),clearTimer:()=>cleared++,catalog:[]});
  function call(id='p0',payload={lobbyId:room.id},transport=`s${id.slice(1)}`) {
    const handlers={};adapter.register({id:transport,data:{playerId:id},on:(name,handler)=>handlers[name]=handler});
    let result;handlers.kinonames_return_lobby(payload,value=>result=value);return result;
  }
  return {room,call,emitted,get cleared(){return cleared;}};
}

test('only current connected host can return finished Kinonames to lobby; rejects without mutation',()=>{
  for (const [id,transport] of [['p1','s1'],['p4','s4'],['unknown','unknown'],['p0','old-socket']]) {
    const f=fixture(),before=JSON.stringify(f.room);
    assert.throws(()=>f.call(id,undefined,transport),/только хост/);
    assert.equal(JSON.stringify(f.room),before);assert.equal(f.cleared,0);assert.equal(f.emitted.length,0);
  }
  const f=fixture();f.room.players[0].connected=false;
  assert.throws(()=>f.call(),/только хост/);
});

test('return requires both game_over room and finished game, Kinonames mode and valid room',()=>{
  for(const change of [r=>r.state='kinonames',r=>r.kinonames.game.phase='guess',r=>r.mode='original',r=>r.kinonames.game=null]) {
    const f=fixture();change(f.room);const before=JSON.stringify(f.room);
    assert.throws(()=>f.call(),/завершите/);assert.equal(JSON.stringify(f.room),before);
  }
  const f=fixture();assert.throws(()=>f.call('p0',null),/не найдена/);
  assert.throws(()=>f.call('p0',{lobbyId:'other'}),/не найдена/);
});

test('return preserves settings and final roles, admits waiters with a valid launch roster',()=>{
  const f=fixture(),r=f.room,settings=r.kinonames.settings,oldGame=r.kinonames.game;
  oldGame.roles.p0.leader=false;oldGame.roles.p2.leader=true;
  assert.deepEqual(f.call(),{success:true});
  assert.equal(r.state,'lobby');assert.equal(r.kinonames.game,null);assert.equal(r.kinonames.settings,settings);
  assert.equal(r.host,'p0');assert.equal(r.creatorId,'p1');assert.equal(r.players.length,5);assert.deepEqual(r.waitingPlayers,[]);
  assert.equal(r.players[4].waiting,false);assert.equal(f.cleared,1);assert.equal(f.emitted.length,1);
  for(const [id,role] of Object.entries(oldGame.roles)) assert.deepEqual(r.kinonames.assignments[id],{team:role.team,leader:role.leader});
  const view=rooms({lobbies:new Map(),emit:()=>{},clearTimer:()=>{},catalog:[]}).publicView(r,'p4');
  assert.equal(view.game,null);assert.ok(view.assignments.p4);assert.equal(view.assignments.p2.leader,true);
  assert.throws(()=>f.call(),/завершите/,'repeated return cannot reset a subsequent lobby');
  K.validateStart(r.players,settings,r.kinonames.assignments);
});

test('socket host return promotes waiting client and re-enables settings then launch', {timeout:15000}, async()=>{
  const {spawn}=require('node:child_process');
  const {io}=require('../frontend/node_modules/socket.io-client');
  const port=3228,child=spawn(process.execPath,['backend/server.js'],{env:{...process.env,PORT:String(port),ROOM_STATE_FILE:''},stdio:['ignore','pipe','pipe']});
  const sockets=[],call=(socket,event,data)=>socket.timeout(2500).emitWithAck(event,data);
  const connect=()=>new Promise((resolve,reject)=>{const socket=io(`http://127.0.0.1:${port}`,{reconnection:false});sockets.push(socket);socket.once('connect',()=>resolve(socket));socket.once('connect_error',reject);});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('server startup timeout')),5000);child.stdout.on('data',data=>{if(String(data).includes('Backend server running')){clearTimeout(timer);resolve();}});child.once('exit',()=>{clearTimeout(timer);reject(Error('server exited'));});});
    const host=await connect(),{lobbyId}=await call(host,'create_lobby',{});
    const members=[];
    for(let i=0;i<4;i++){const socket=i===0?host:await connect(),joined=await call(socket,'join_lobby',{lobbyId,nickname:`Return${i}`});assert.equal(joined.success,true);members.push({socket,player:joined.player});}
    const payload={lobbyId};
    assert.equal((await call(host,'update_target_vp',{lobbyId,mode:'kinonames'})).success,true);
    assert.equal((await call(host,'kinonames_settings',{lobbyId,settings:{variant:'competitive',competitive:{guessSeconds:5,clueSeconds:60}}})).success,true);
    assert.equal((await call(host,'launch_game',lobbyId)).success,true);
    assert.equal((await call(host,'kinonames_return_lobby',payload)).success,false);
    const waiter=await connect(),joined=await call(waiter,'join_lobby',{lobbyId,nickname:'Waiter'});
    assert.equal(joined.lobby.state,'waiting');
    const refresh=async member=>(await call(member.socket,'join_lobby',{lobbyId,sessionToken:member.player.sessionToken})).lobby;
    const initial=await refresh(members[0]),roles=initial.kinonames.game.assignments,active=initial.kinonames.game.activeTeam;
    const leader=members.find(m=>roles[m.player.id].team===active&&roles[m.player.id].leader);
    const guesser=members.find(m=>roles[m.player.id].team===active&&!roles[m.player.id].leader);
    const game=(await refresh(leader)).kinonames.game,black=game.board.find(card=>card.color==='black');
    const action={gameId:game.gameId,turnId:game.turnId};
    assert.equal((await call(leader.socket,'kinonames_action',{lobbyId,action:{...action,type:'clue',word:'Тьма',count:1}})).success,true);
    assert.equal((await call(guesser.socket,'kinonames_action',{lobbyId,action:{...action,type:'vote',cardId:black.id}})).success,true);
    assert.equal((await refresh(members[0])).state,'game_over');
    assert.equal((await call(members[1].socket,'kinonames_return_lobby',payload)).success,false);
    assert.equal((await call(waiter,'kinonames_return_lobby',payload)).success,false);
    assert.equal((await call(host,'kinonames_return_lobby',payload)).success,true);
    const view=(await call(waiter,'join_lobby',{lobbyId,sessionToken:joined.player.sessionToken})).lobby;
    assert.equal(view.state,'lobby');assert.equal(view.players.length,5);assert.equal(view.kinonames.game,null);
    assert.equal((await call(host,'kinonames_return_lobby',payload)).success,false);
    assert.equal((await call(host,'kinonames_settings',{lobbyId,settings:{variant:'competitive',competitive:{guessSeconds:45,clueSeconds:90}}})).success,true);
    assert.equal((await call(host,'launch_game',lobbyId)).success,true);
    const next=(await refresh(members[0])).kinonames.game;
    assert.notEqual(next.gameId,game.gameId);assert.equal(next.settings.competitive.guessSeconds,45);
  } finally {
    sockets.forEach(s=>s.close());child.kill();
    await new Promise(resolve=>{if(child.exitCode!==null)return resolve();child.once('exit',resolve);setTimeout(resolve,1000).unref();});
  }
});
