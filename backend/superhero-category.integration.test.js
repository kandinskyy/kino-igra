const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { io } = require('../frontend/node_modules/socket.io-client');
const pools = {
  superheroes: require('../shared/superhero-catalog.json').works,
  superhero_characters: require('../shared/superhero-characters.json'),
};

test('real rating rooms enforce exclusive superhero selection and keep both modes inside the collection', { timeout: 18000 }, async () => {
  const port = 3211;
  const server = spawn(process.execPath, ['backend/server.js'], { env: { ...process.env, PORT: String(port), ROOM_STATE_FILE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const clients = [];
  const call = (socket, event, payload) => socket.timeout(2500).emitWithAck(event, payload);
  const connect = () => new Promise((resolve, reject) => {
    const socket = io(`http://localhost:${port}`, { reconnection: false });
    clients.push(socket); socket.once('connect', () => resolve(socket)); socket.once('connect_error', reject);
  });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', data => { if (String(data).includes('Backend server running')) resolve(); });
      server.once('exit', () => reject(Error('Test server exited')));
    });
    for (const category of Object.keys(pools)) {
    const ids = new Set(pools[category].map(work => work.id));
    for (const mode of ['original', 'opinion']) {
      const host = await connect(), guest = await connect();
      const { lobbyId } = await call(host, 'create_lobby', { targetVP: 30 });
      const session = await call(host, 'join_lobby', { lobbyId, nickname: `Host ${mode}` });
      await call(guest, 'join_lobby', { lobbyId, nickname: `Guest ${mode}` });
      assert.equal((await call(guest, 'update_target_vp', { lobbyId, categories: [category] })).success, false);
      for (const categories of [[category, 'films'], ['cartoons', category], ['superheroes', 'superhero_characters']]) {
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode, targetVP: 99, categories })).success, false);
      }
      const snapshot = await call(host, 'join_lobby', { lobbyId, sessionToken: session.player.sessionToken });
      assert.deepEqual(snapshot.lobby.categories, ['films']);
      assert.equal(snapshot.lobby.targetVP, 30);
      assert.equal(snapshot.lobby.characterUniverses, null);
      const settings = { lobbyId, characterUniverses: ['DC', 'Sonic', 'DC'] };
      if (category === 'superhero_characters') {
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode: 'kinonames' })).success, true);
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode, categories: [category, 'films'], characterUniverses: ['God of War'] })).success, false);
        const kinonamesLobby = await call(host, 'join_lobby', { lobbyId, sessionToken: session.player.sessionToken });
        assert.equal(kinonamesLobby.lobby.mode, 'kinonames');
        assert.equal(kinonamesLobby.lobby.characterUniverses, null);
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode, categories: [category, category], targetVP: 42, characterUniverses: ['God of War'] })).success, true);
        for (const characterUniverses of [['unknown'], [], 'DC', { DC: true }, [null], ['DC', 'unknown']]) {
          assert.equal((await call(host, 'update_target_vp', { lobbyId, targetVP: 99, characterUniverses })).success, false);
        }
        const tooSmall = await call(host, 'launch_game', lobbyId);
        assert.equal(tooSmall.success, false);
        assert.match(tooSmall.message, /5/);
        const stillInLobby = await call(host, 'join_lobby', { lobbyId, sessionToken: session.player.sessionToken });
        assert.equal(stillInLobby.lobby.state, 'lobby');
        assert.equal(stillInLobby.lobby.roundId, 0);
        assert.equal(stillInLobby.lobby.targetVP, 42);
        assert.equal((await call(guest, 'update_target_vp', settings)).success, false);
        assert.equal((await call(host, 'update_target_vp', { lobbyId, characterUniverses: null })).success, true);
        const reset = await call(host, 'join_lobby', { lobbyId, sessionToken: session.player.sessionToken });
        assert.equal(reset.lobby.characterUniverses, null);
        assert.equal((await call(host, 'update_target_vp', settings)).success, true);
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode: 'kinonames' })).success, true);
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode })).success, true);
      } else {
        assert.equal((await call(host, 'update_target_vp', { lobbyId, mode, categories: [category, category] })).success, true);
        assert.equal((await call(host, 'update_target_vp', settings)).success, false);
      }
      await call(host, 'launch_game', lobbyId);
      const started = await call(host, 'join_lobby', { lobbyId, sessionToken: session.player.sessionToken });
      assert.deepEqual(started.lobby.categories, [category]);
      assert.equal(started.lobby.mode, mode);
      assert.equal(started.lobby.movies.length, 5);
      assert.equal(new Set(started.lobby.movies.map(movie => movie.id)).size, 5);
      assert.ok(started.lobby.movies.every(movie => ids.has(movie.id)));
      if (category === 'superhero_characters') {
        assert.deepEqual(started.lobby.characterUniverses, ['DC', 'Sonic']);
        assert.ok(started.lobby.movies.every(character => ['DC', 'Sonic'].includes(character.universe)));
        assert.ok(started.lobby.movies.every(movie => movie.kind === 'character' && movie.posterUrl === pools.superhero_characters.find(character => character.id === movie.id)?.posterUrl));
        assert.equal((await call(host, 'update_target_vp', { lobbyId, characterUniverses: null })).success, false);
        const rerollSocket = mode === 'opinion' && started.lobby.criticId !== session.player.id ? guest : host;
        const rerolled = await call(rerollSocket, 'reroll_movie', { lobbyId, movieId: started.lobby.movies[0].id, roundId: started.lobby.roundId });
        assert.equal(rerolled.success, true, rerolled.message);
        const refreshed = await call(host, 'join_lobby', { lobbyId, sessionToken: session.player.sessionToken });
        assert.notEqual(refreshed.lobby.movies[0].id, started.lobby.movies[0].id);
        assert.ok(refreshed.lobby.movies.every(character => ['DC', 'Sonic'].includes(character.universe)));
      }
      host.disconnect(); guest.disconnect();
    }
    }
  } finally {
    clients.forEach(socket => socket.disconnect()); server.kill();
    await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
  }
});
