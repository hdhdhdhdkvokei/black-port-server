// BLACK PORT RP — игровой сервер (Node.js + WebSocket + раздача игры)
// В папке рядом с server.js должен лежать файл game.html — сама игра.
// Установка: npm install ws
// Запуск:     node server.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const ACCOUNTS_FILE = 'accounts.json';
const GAME_FILE = path.join(__dirname, 'game.html');

let accounts = {};
try { accounts = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8')); } catch (e) {}

function saveAccounts() {
  try { fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2)); } catch (e) {}
}

function hashPass(p) {
  return crypto.createHash('sha256').update('blackport::' + p).digest('hex');
}

// HTTP-сервер: отдаёт игру по ссылке и принимает WebSocket-подключения
const httpServer = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html' || url === '/game.html') {
    fs.readFile(GAME_FILE, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Файл game.html не найден. Загрузи файл игры в репозиторий рядом с server.js.');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

const wss = new WebSocket.Server({ server: httpServer });
const clients = new Map(); // ws -> nick
const states = new Map();  // nick -> {x,z,angle,inCar}

function broadcast(obj) {
  const data = JSON.stringify(obj);
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }
}

wss.on('connection', (ws) => {
  let nick = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }

    if (msg.type === 'auth') {
      const n = String(msg.nick || '').trim();
      const pass = String(msg.pass || '');
      if (!/^[A-Za-z0-9_]{3,16}$/.test(n)) {
        ws.send(JSON.stringify({ type: 'authErr', msg: 'Ник: латиница/цифры, 3-16 символов' }));
        return;
      }
      if (pass.length < 4) {
        ws.send(JSON.stringify({ type: 'authErr', msg: 'Пароль от 4 символов' }));
        return;
      }
      for (const existing of clients.values()) {
        if (existing === n) {
          ws.send(JSON.stringify({ type: 'authErr', msg: 'Этот ник уже в игре!' }));
          return;
        }
      }
      if (msg.action === 'register') {
        if (accounts[n]) {
          ws.send(JSON.stringify({ type: 'authErr', msg: 'Ник занят на сервере!' }));
          return;
        }
        accounts[n] = { pass: hashPass(pass), money: 0 };
        saveAccounts();
        nick = n;
        clients.set(ws, n);
        ws.send(JSON.stringify({ type: 'authOk', money: 0, created: true }));
        console.log('Новый аккаунт: ' + n);
        return;
      }
      const acc = accounts[n];
      if (!acc) {
        ws.send(JSON.stringify({ type: 'authErr', msg: 'Аккаунта нет. Сначала регистрация.' }));
        return;
      }
      if (acc.pass !== hashPass(pass)) {
        ws.send(JSON.stringify({ type: 'authErr', msg: 'Неверный пароль!' }));
        return;
      }
      nick = n;
      clients.set(ws, n);
      ws.send(JSON.stringify({ type: 'authOk', money: acc.money || 0 }));
      console.log('Вход: ' + n);
      return;
    }

    if (!nick) return;

    if (msg.type === 'state') {
      states.set(nick, {
        x: Number(msg.x) || 0,
        z: Number(msg.z) || 0,
        angle: Number(msg.angle) || 0,
        inCar: !!msg.inCar
      });
    } else if (msg.type === 'save') {
      if (accounts[nick]) {
        accounts[nick].money = Math.max(0, Math.floor(Number(msg.money) || 0));
      }
    }
  });

  ws.on('close', () => {
    if (nick) {
      clients.delete(ws);
      states.delete(nick);
      console.log('Вышел: ' + nick);
    }
  });
});

// Рассылка позиций игроков 10 раз в секунду
setInterval(() => {
  if (states.size === 0) return;
  const list = [];
  for (const [n, s] of states) list.push({ nick: n, x: s.x, z: s.z, angle: s.angle, inCar: s.inCar });
  broadcast({ type: 'players', list });
}, 100);

// Автосохранение аккаунтов раз в 30 секунд
setInterval(() => saveAccounts(), 30000);

httpServer.listen(PORT, () => {
  console.log('BLACK PORT RP сервер запущен на порту ' + PORT);
  console.log('Игра доступна по адресу: http://localhost:' + PORT + '/');
});
