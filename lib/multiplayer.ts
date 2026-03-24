import firebase from 'firebase/compat/app';
import 'firebase/compat/database';

const FIREBASE_CONFIG = {
  apiKey:            'AIzaSyDSpO-4cTlrNniiq4RuH1q7etS1j-AUyh4',
  authDomain:        'chess-game-5520b.firebaseapp.com',
  databaseURL:       'https://chess-game-5520b-default-rtdb.europe-west1.firebasedatabase.app',
  projectId:         'chess-game-5520b',
  storageBucket:     'chess-game-5520b.firebasestorage.app',
  messagingSenderId: '550670505702',
  appId:             '1:550670505702:web:e7cf441a68e8d430c4cd27',
};

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let db: firebase.database.Database | null = null;
let roomRef: firebase.database.Reference | null = null;

function getDb(): firebase.database.Database {
  if (!db) {
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
    db = firebase.database();
  }
  return db;
}

function generateRoomId(): string {
  return Array.from({ length: 6 }, () =>
    CHARS[Math.floor(Math.random() * CHARS.length)]
  ).join('');
}

export interface LastMove { from: string; to: string; }

export function createRoom(
  onOpponentJoined: () => void,
  onMoveMade: (fen: string, lastMove: LastMove) => void,
  onOpponentLeft: () => void,
): string {
  const roomId = generateRoomId();
  roomRef = getDb().ref('rooms/' + roomId);

  roomRef.set({
    fen:    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn:   'w',
    status: 'waiting',
  });

  roomRef.onDisconnect().update({ status: 'abandoned' });

  let prevStatus = 'waiting';
  roomRef.on('value', (snap: firebase.database.DataSnapshot) => {
    const data = snap.val();
    if (!data) return;

    if (data.status === 'abandoned' && prevStatus !== 'abandoned') {
      prevStatus = 'abandoned';
      onOpponentLeft();
      return;
    }

    if (prevStatus === 'waiting' && data.status === 'active') {
      prevStatus = 'active';
      onOpponentJoined();
      return;
    }

    prevStatus = data.status;

    if (data.status === 'active' && data.turn === 'w' && data.lastMove) {
      onMoveMade(data.fen, data.lastMove);
    }
  });

  return roomId;
}

export function joinRoom(
  roomId: string,
  onMoveMade: (fen: string, lastMove: LastMove) => void,
  onError: (msg: string) => void,
  onOpponentLeft: () => void,
): void {
  roomRef = getDb().ref('rooms/' + roomId);

  roomRef.once('value', (snap: firebase.database.DataSnapshot) => {
    const data = snap.val();
    if (!data || data.status !== 'waiting') {
      onError('Room not found or already started.');
      roomRef = null;
      return;
    }

    roomRef!.update({ status: 'active' });
    roomRef!.onDisconnect().update({ status: 'abandoned' });

    let initialized = false;
    roomRef!.on('value', (snap2: firebase.database.DataSnapshot) => {
      const d = snap2.val();
      if (!d) return;
      if (!initialized) { initialized = true; return; }

      if (d.status === 'abandoned') {
        onOpponentLeft();
        return;
      }

      if (d.status === 'active' && d.turn === 'b' && d.lastMove) {
        onMoveMade(d.fen, d.lastMove);
      }
    });
  });
}

export function sendMove(fen: string, from: string, to: string): void {
  if (!roomRef) return;
  const turn = fen.split(' ')[1];
  roomRef.update({ fen, turn, lastMove: { from, to }, status: 'active' });
}

export function leaveRoom(): void {
  if (!roomRef) return;
  roomRef.update({ status: 'abandoned' });
  roomRef.off();
  roomRef.onDisconnect().cancel();
  roomRef = null;
}
