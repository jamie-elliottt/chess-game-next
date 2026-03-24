'use client';

import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess, Square } from 'chess.js';
import { getBestMove } from '@/lib/ai';
import * as Multiplayer from '@/lib/multiplayer';

// ── Types ─────────────────────────────────────────────────────────────────────

type GameMode   = 'hvh' | 'hva' | 'hvo';
type PlayerColor = 'w' | 'b';
type StatusType = 'active' | 'check' | 'checkmate' | 'draw' | 'thinking';

interface LastMove     { from: string; to: string; }
interface LegalTarget  { sq: string; isCapture: boolean; }
interface PendingPromo { from: string; to: string; color: 'w' | 'b'; }

// ── Constants ─────────────────────────────────────────────────────────────────

const PIECE_IMG = (code: string) =>
  `https://chessboardjs.com/img/chesspieces/wikipedia/${code}.png`;

const PIECE_ORDER = ['q', 'r', 'b', 'n', 'p'] as const;
const PIECE_START: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

const BOARD_THEMES = {
  brown: { darkSquareStyle:  { backgroundColor: '#b58863' },
           lightSquareStyle: { backgroundColor: '#f0d9b5' } },
  green: { darkSquareStyle:  { backgroundColor: '#769656' },
           lightSquareStyle: { backgroundColor: '#eeeed2' } },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function computeStatus(game: Chess, aiThinking: boolean): { text: string; type: StatusType } {
  if (aiThinking) return { text: 'AI is thinking…', type: 'thinking' };
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'Black' : 'White';
    return { text: `Checkmate — ${winner} wins!`, type: 'checkmate' };
  }
  if (game.isStalemate())            return { text: 'Stalemate — Draw!', type: 'draw' };
  if (game.isThreefoldRepetition())  return { text: 'Draw by threefold repetition.', type: 'draw' };
  if (game.isInsufficientMaterial()) return { text: 'Draw — insufficient material.', type: 'draw' };
  if (game.isDraw())                 return { text: 'Draw by fifty-move rule.', type: 'draw' };
  if (game.isCheck()) {
    const who = game.turn() === 'w' ? 'White' : 'Black';
    return { text: `${who} is in check!`, type: 'check' };
  }
  const who = game.turn() === 'w' ? 'White' : 'Black';
  return { text: `${who} to move`, type: 'active' };
}

function computeCaptures(game: Chess): {
  topHtml: React.ReactNode[];
  botHtml: React.ReactNode[];
} {
  const onBoard: Record<string, Record<string, number>> = {
    w: { p:0,n:0,b:0,r:0,q:0 },
    b: { p:0,n:0,b:0,r:0,q:0 },
  };
  game.board().forEach(row => row.forEach(sq => {
    if (sq) onBoard[sq.color][sq.type]++;
  }));

  const capturedW: Record<string, number> = {}; // white pieces captured by Black
  const capturedB: Record<string, number> = {}; // black pieces captured by White
  let wVal = 0, bVal = 0;

  PIECE_ORDER.forEach(type => {
    capturedW[type] = PIECE_START[type] - onBoard.w[type];
    capturedB[type] = PIECE_START[type] - onBoard.b[type];
    bVal += capturedW[type] * PIECE_VALUE[type];
    wVal += capturedB[type] * PIECE_VALUE[type];
  });

  function buildPieces(col: 'w' | 'b', captured: Record<string, number>): React.ReactNode[] {
    const groups: React.ReactNode[] = [];
    PIECE_ORDER.forEach(type => {
      const count = captured[type];
      if (count === 0) return;
      const code = col + type.toUpperCase();
      groups.push(
        <div key={type} className="flex items-center">
          {Array.from({ length: count }, (_, i) => (
            <img
              key={i}
              src={PIECE_IMG(code)}
              alt={type}
              className="w-8 h-8 opacity-90"
              style={{ marginLeft: i === 0 ? 0 : '-12px' }}
            />
          ))}
        </div>
      );
    });
    return groups;
  }

  const diff = wVal - bVal;
  const topPieces = buildPieces('w', capturedW);
  const botPieces = buildPieces('b', capturedB);

  if (diff < 0) topPieces.push(<span key="adv" className="text-sm font-bold text-indigo-400 ml-2">+{-diff}</span>);
  if (diff > 0) botPieces.push(<span key="adv" className="text-sm font-bold text-indigo-400 ml-2">+{diff}</span>);

  return { topHtml: topPieces, botHtml: botPieces };
}

// ── Status Bar Color ──────────────────────────────────────────────────────────

const STATUS_STYLES: Record<StatusType, string> = {
  active:    'border-l-4 border-emerald-500 bg-[#1a1a2e]',
  check:     'border-l-4 border-amber-500 bg-[#1f1a10]',
  checkmate: 'border-l-4 border-red-500 bg-[#1f1010]',
  draw:      'border-l-4 border-blue-400 bg-[#1a1a2e]',
  thinking:  'border-l-4 border-purple-500 bg-[#1a1a2e]',
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function ChessGame() {
  const gameRef    = useRef(new Chess());
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [fen,           setFen]           = useState<string>(() => new Chess().fen());
  const [gameMode,      setGameMode]      = useState<GameMode>('hvh');
  const [playerColor,   setPlayerColor]   = useState<PlayerColor>('w');
  const [myColor,       setMyColor]       = useState<PlayerColor>('w');
  const [roomActive,    setRoomActive]    = useState(false);
  const [aiThinking,    setAiThinking]    = useState(false);
  const [lastMove,      setLastMove]      = useState<LastMove | null>(null);
  const [selectedSq,    setSelectedSq]    = useState<string | null>(null);
  const [legalTargets,  setLegalTargets]  = useState<LegalTarget[]>([]);
  const [hoverTargets,  setHoverTargets]  = useState<LegalTarget[]>([]);
  const [orientation,   setOrientation]   = useState<'white' | 'black'>('white');
  const [boardTheme,    setBoardTheme]    = useState<'brown' | 'green'>('brown');
  const [showPlayMenu,  setShowPlayMenu]  = useState(false);
  const [status,        setStatus]        = useState({ text: 'White to move', type: 'active' as StatusType });
  const [moveHistory,   setMoveHistory]   = useState<string[]>([]);
  const [pendingPromo,  setPendingPromo]  = useState<PendingPromo | null>(null);
  const [captureNodes,  setCaptureNodes]  = useState<{ top: React.ReactNode[]; bot: React.ReactNode[] }>({ top: [], bot: [] });

  // Online room state
  const [roomStage,     setRoomStage]     = useState<'lobby' | 'waiting' | 'active'>('lobby');
  const [roomCode,      setRoomCode]      = useState('');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [roomInfo,      setRoomInfo]      = useState('');

  // ── Sync UI after every move ───────────────────────────────────────────────

  const syncUi = useCallback((thinking = false) => {
    const game = gameRef.current;
    setFen(game.fen());
    setStatus(computeStatus(game, thinking));
    setMoveHistory(game.history());
    const { topHtml, botHtml } = computeCaptures(game);
    setCaptureNodes({ top: topHtml, bot: botHtml });
  }, []);

  // ── AI ─────────────────────────────────────────────────────────────────────

  const triggerAi = useCallback((mode: GameMode, plColor: PlayerColor) => {
    setAiThinking(true);
    syncUi(true);
    aiTimerRef.current = setTimeout(() => {
      const game = gameRef.current;
      const best = getBestMove(game, 3);
      if (best) {
        const result = game.move(best);
        if (result) setLastMove({ from: result.from, to: result.to });
      }
      setAiThinking(false);
      syncUi(false);
    }, 50);
  }, [syncUi]);

  // ── New Game ───────────────────────────────────────────────────────────────

  const startNewGame = useCallback((
    mode: GameMode = gameMode,
    plColor: PlayerColor = playerColor,
    orient: 'white' | 'black' = orientation,
  ) => {
    if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
    gameRef.current = new Chess();
    setLastMove(null);
    setSelectedSq(null);
    setLegalTargets([]);
    setPendingPromo(null);
    syncUi(false);

    if (mode === 'hva' && plColor === 'b') {
      triggerAi(mode, plColor);
    }
  }, [gameMode, playerColor, orientation, syncUi, triggerAi]);

  useEffect(() => {
    syncUi(false);
  }, [syncUi]);

  // ── After every human move ────────────────────────────────────────────────

  const afterMove = useCallback((from: string, to: string, mode: GameMode, plColor: PlayerColor) => {
    setLastMove({ from, to });
    setSelectedSq(null);
    setLegalTargets([]);

    const game = gameRef.current;
    syncUi(false);

    if (mode === 'hvo') {
      Multiplayer.sendMove(game.fen(), from, to);
    }

    if (mode === 'hva' && !game.isGameOver() && game.turn() !== plColor) {
      triggerAi(mode, plColor);
    }
  }, [syncUi, triggerAi]);

  // ── Can drag? ─────────────────────────────────────────────────────────────

  const canDragPiece = useCallback(({ piece, square }: { isSparePiece: boolean; piece: { pieceType: string }; square: string | null }) => {
    const game = gameRef.current;
    if (game.isGameOver() || aiThinking || !square) return false;
    const pieceColor = piece.pieceType[0] as PlayerColor;
    if (gameMode === 'hvh') return pieceColor === game.turn();
    if (gameMode === 'hvo') {
      if (!roomActive) return false;
      return pieceColor === myColor && game.turn() === myColor;
    }
    return pieceColor === playerColor && game.turn() === playerColor;
  }, [gameMode, playerColor, myColor, roomActive, aiThinking]);

  // ── Drag drop ─────────────────────────────────────────────────────────────

  const onPieceDrop = useCallback(({ piece, sourceSquare, targetSquare }: {
    piece: { pieceType: string; position: string; isSparePiece: boolean };
    sourceSquare: string;
    targetSquare: string | null;
  }): boolean => {
    if (!targetSquare) return false;
    const game = gameRef.current;
    const movingPiece = game.get(sourceSquare as Square);

    // Detect pawn promotion
    if (
      movingPiece?.type === 'p' &&
      ((movingPiece.color === 'w' && targetSquare[1] === '8') ||
       (movingPiece.color === 'b' && targetSquare[1] === '1'))
    ) {
      const legal = game.moves({ square: sourceSquare as Square, verbose: true })
        .some(m => m.to === targetSquare);
      if (legal) {
        setPendingPromo({ from: sourceSquare, to: targetSquare, color: movingPiece.color });
      }
      return false; // snap back; board updates after dialog choice
    }

    if (sourceSquare === targetSquare) return false;
    let result;
    try {
      result = game.move({ from: sourceSquare as Square, to: targetSquare as Square });
    } catch {
      return false;
    }
    if (!result) return false;
    afterMove(result.from, result.to, gameMode, playerColor);
    return true;
  }, [gameMode, playerColor, afterMove]);

  // ── Click-to-move ─────────────────────────────────────────────────────────

  const onSquareClick = useCallback(({ piece, square }: {
    piece: { pieceType: string } | null;
    square: string;
  }) => {
    const game = gameRef.current;
    if (game.isGameOver() || aiThinking) return;

    const turn = game.turn();

    // Check if we can interact (based on mode)
    const canAct = () => {
      if (gameMode === 'hvh') return true;
      if (gameMode === 'hvo') return roomActive && turn === myColor;
      return turn === playerColor;
    };

    if (!canAct()) return;

    // If a piece is already selected, try to move there
    if (selectedSq) {
      const movingPiece = game.get(selectedSq as Square);

      // Pawn promotion via click
      if (
        movingPiece?.type === 'p' &&
        ((movingPiece.color === 'w' && square[1] === '8') ||
         (movingPiece.color === 'b' && square[1] === '1'))
      ) {
        const legal = game.moves({ square: selectedSq as Square, verbose: true })
          .some(m => m.to === square);
        if (legal) {
          setPendingPromo({ from: selectedSq, to: square, color: movingPiece.color });
          setSelectedSq(null);
          setLegalTargets([]);
          return;
        }
      }

      // Try normal move
      if (selectedSq !== square) {
        let result;
        try { result = game.move({ from: selectedSq as Square, to: square as Square }); } catch { /* invalid */ }
        if (result) {
          afterMove(result.from, result.to, gameMode, playerColor);
          return;
        }
      }
    }

    // Select a piece
    if (piece && piece.pieceType[0] === turn) {
      const moves = game.moves({ square: square as Square, verbose: true });
      if (moves.length) {
        setSelectedSq(square);
        setLegalTargets(moves.map(m => ({
          sq: m.to,
          isCapture: !!game.get(m.to as Square),
        })));
        return;
      }
    }

    // Clicked empty or enemy square without a selection
    setSelectedSq(null);
    setLegalTargets([]);
  }, [gameMode, playerColor, myColor, roomActive, aiThinking, selectedSq, afterMove]);

  // ── Promotion choice ──────────────────────────────────────────────────────

  const completePromotion = useCallback((promo: 'q' | 'r' | 'b' | 'n') => {
    if (!pendingPromo) return;
    const game = gameRef.current;
    let result;
    try {
      result = game.move({ from: pendingPromo.from as Square, to: pendingPromo.to as Square, promotion: promo });
    } catch { /* invalid */ }
    setPendingPromo(null);
    if (!result) return;
    afterMove(result.from, result.to, gameMode, playerColor);
  }, [pendingPromo, gameMode, playerColor, afterMove]);

  // ── Hover highlights ──────────────────────────────────────────────────────

  const onMouseOverSquare = useCallback(({ piece, square }: { piece: { pieceType: string } | null; square: string }) => {
    if (!piece || selectedSq) return;
    const game = gameRef.current;
    if (game.isGameOver() || aiThinking) return;
    const pieceColor = piece.pieceType[0] as PlayerColor;
    if (pieceColor !== game.turn()) return;
    if (gameMode === 'hva' && pieceColor !== playerColor) return;
    if (gameMode === 'hvo' && pieceColor !== myColor) return;
    const moves = game.moves({ square: square as Square, verbose: true });
    setHoverTargets(moves.map(m => ({ sq: m.to, isCapture: !!game.get(m.to as Square) })));
  }, [selectedSq, aiThinking, gameMode, playerColor, myColor]);

  const onMouseOutSquare = useCallback(() => {
    setHoverTargets([]);
  }, []);

  // ── Square highlights ─────────────────────────────────────────────────────

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};

    if (lastMove) {
      styles[lastMove.from] = { backgroundColor: 'rgba(170,190,80,0.45)' };
      styles[lastMove.to]   = { backgroundColor: 'rgba(170,190,80,0.45)' };
    }

    if (selectedSq) {
      styles[selectedSq] = { backgroundColor: 'rgba(255,230,0,0.4)' };
    }

    // Hover dots (shown when no piece is selected yet)
    hoverTargets.forEach(({ sq, isCapture }) => {
      styles[sq] = isCapture
        ? { background: 'radial-gradient(circle, transparent 52%, rgba(0,0,0,0.5) 53%, rgba(0,0,0,0.5) 72%, transparent 73%)' }
        : { background: 'radial-gradient(circle, rgba(0,0,0,0.45) 28%, transparent 29%)' };
    });

    // Click-selected dots (shown after clicking a piece)
    legalTargets.forEach(({ sq, isCapture }) => {
      styles[sq] = isCapture
        ? { background: 'radial-gradient(circle, transparent 52%, rgba(0,0,0,0.5) 53%, rgba(0,0,0,0.5) 72%, transparent 73%)' }
        : { background: 'radial-gradient(circle, rgba(0,0,0,0.45) 28%, transparent 29%)' };
    });

    return styles;
  }, [lastMove, selectedSq, hoverTargets, legalTargets]);

  // ── Mode change ───────────────────────────────────────────────────────────

  const handleModeChange = useCallback((mode: GameMode) => {
    setGameMode(mode);
    setShowPlayMenu(false);
    setRoomActive(false);
    setRoomStage('lobby');
    setRoomCodeInput('');
    setRoomInfo('');
    Multiplayer.leaveRoom();

    const newOrientation = (mode === 'hva' && playerColor === 'b') ? 'black' : 'white';
    setOrientation(newOrientation);
    startNewGame(mode, playerColor, newOrientation);
  }, [playerColor, startNewGame]);

  // ── Online room ───────────────────────────────────────────────────────────

  const handleCreateRoom = useCallback(() => {
    const code = Multiplayer.createRoom(
      () => {
        setMyColor('w');
        setRoomInfo('You are White');
        setRoomStage('active');
        startOnlineGame('white', 'w');
      },
      (fen, lastMv) => applyRemoteMove(fen, lastMv),
      () => {
        setRoomActive(false);
        setStatus({ text: 'Opponent disconnected.', type: 'draw' });
      },
    );
    setRoomCode(code);
    setRoomStage('waiting');
    setStatus({ text: 'Waiting for opponent…', type: 'thinking' });
  }, []);

  const handleJoinRoom = useCallback(() => {
    const code = roomCodeInput.trim().toUpperCase();
    if (code.length !== 6) return;
    Multiplayer.joinRoom(
      code,
      (fen, lastMv) => applyRemoteMove(fen, lastMv),
      (msg) => setStatus({ text: msg, type: 'check' }),
      () => {
        setRoomActive(false);
        setStatus({ text: 'Opponent disconnected.', type: 'draw' });
      },
    );
    setMyColor('b');
    setRoomInfo(`Room ${code} — You are Black`);
    setRoomStage('active');
    startOnlineGame('black', 'b');
  }, [roomCodeInput]);

  function startOnlineGame(orient: 'white' | 'black', color: PlayerColor) {
    if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
    gameRef.current = new Chess();
    setOrientation(orient);
    setMyColor(color);
    setRoomActive(true);
    setLastMove(null);
    setSelectedSq(null);
    setLegalTargets([]);
    setPendingPromo(null);
    syncUi(false);
  }

  function applyRemoteMove(fen: string, lastMv: Multiplayer.LastMove) {
    gameRef.current.load(fen);
    setLastMove(lastMv);
    syncUi(false);
  }

  const handleLeaveRoom = useCallback(() => {
    Multiplayer.leaveRoom();
    setRoomActive(false);
    setRoomStage('lobby');
    setRoomCode('');
    setRoomCodeInput('');
    setRoomInfo('');
    handleModeChange('hvh');
  }, [handleModeChange]);

  // ── Undo ──────────────────────────────────────────────────────────────────

  const handleUndo = useCallback(() => {
    if (gameMode === 'hvo') return;
    const game = gameRef.current;
    if (game.isGameOver() || aiThinking) return;
    game.undo();
    if (gameMode === 'hva') game.undo();
    setLastMove(null);
    setSelectedSq(null);
    setLegalTargets([]);
    syncUi(false);
  }, [gameMode, aiThinking, syncUi]);

  // ── Move history scroll ────────────────────────────────────────────────────

  const historyEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    historyEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [moveHistory]);

  // ── Render ────────────────────────────────────────────────────────────────

  const theme = BOARD_THEMES[boardTheme];

  const modeLabels: Record<GameMode, string> = {
    hvh: 'Human vs Human',
    hva: 'Human vs AI',
    hvo: 'Online',
  };

  // Rows for move history table
  const historyRows: { n: number; white: string; black: string }[] = [];
  for (let i = 0; i < moveHistory.length; i += 2) {
    historyRows.push({
      n: Math.floor(i / 2) + 1,
      white: moveHistory[i] ?? '',
      black: moveHistory[i + 1] ?? '',
    });
  }

  return (
    <div className="flex gap-8 items-start max-w-7xl w-full">

      {/* ── Left Controls ────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4 w-56 shrink-0 pt-12">

        {/* Play / Mode Selector */}
        <div className="flex flex-col gap-2">
          <button
            onClick={() => setShowPlayMenu(v => !v)}
            className="flex items-center justify-between w-full px-4 py-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-base font-semibold transition-colors"
          >
            <span>Play</span>
            <svg
              className={`w-5 h-5 transition-transform ${showPlayMenu ? 'rotate-180' : ''}`}
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {showPlayMenu && (
            <div className="flex flex-col gap-1.5 pl-1">
              {(['hvh', 'hva', 'hvo'] as GameMode[]).map(m => (
                <button
                  key={m}
                  onClick={() => handleModeChange(m)}
                  className={`w-full text-left px-4 py-2.5 rounded-lg text-base transition-colors ${
                    gameMode === m
                      ? 'bg-indigo-700 text-white font-semibold'
                      : 'bg-[#1e1e36] text-[#b0b0d0] hover:bg-[#2a2a50] hover:text-white'
                  }`}
                >
                  {modeLabels[m]}
                </button>
              ))}
            </div>
          )}

          {/* Current mode badge */}
          {!showPlayMenu && (
            <p className="text-sm text-[#666688] px-1">{modeLabels[gameMode]}</p>
          )}
        </div>

        {/* Color picker (HvA only) */}
        {gameMode === 'hva' && (
          <div className="flex flex-col gap-1">
            <p className="text-sm text-[#666688] uppercase tracking-wide">Play as</p>
            <div className="flex gap-2">
              {(['w', 'b'] as PlayerColor[]).map(c => (
                <button
                  key={c}
                  onClick={() => {
                    setPlayerColor(c);
                    const newOrient = c === 'b' ? 'black' : 'white';
                    setOrientation(newOrient);
                    startNewGame(gameMode, c, newOrient);
                  }}
                  className={`flex-1 py-2 rounded text-sm font-semibold transition-colors ${
                    playerColor === c
                      ? 'bg-indigo-600 text-white'
                      : 'bg-[#1e1e36] text-[#b0b0d0] hover:bg-[#2a2a50]'
                  }`}
                >
                  {c === 'w' ? 'White' : 'Black'}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="h-px bg-[#2a2a46]" />

        {/* New Game */}
        <button
          onClick={() => startNewGame(gameMode, playerColor, orientation)}
          className="w-full px-4 py-2.5 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] hover:border-[#5555aa] text-base text-[#d4d4e8] font-medium transition-colors"
        >
          New Game
        </button>

        {/* Flip */}
        <button
          onClick={() => setOrientation(o => o === 'white' ? 'black' : 'white')}
          className="w-full px-4 py-2.5 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] hover:border-[#5555aa] text-base text-[#d4d4e8] font-medium transition-colors"
        >
          Flip Board
        </button>

        {/* Undo */}
        <button
          onClick={handleUndo}
          disabled={gameMode === 'hvo' || aiThinking}
          className="w-full px-4 py-2.5 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] hover:border-[#5555aa] text-base text-[#d4d4e8] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Undo
        </button>

        <div className="h-px bg-[#2a2a46]" />

        {/* Board theme */}
        <div className="flex flex-col gap-1">
          <p className="text-sm text-[#666688] uppercase tracking-wide">Board</p>
          <div className="flex gap-2">
            {(['brown', 'green'] as const).map(t => (
              <button
                key={t}
                onClick={() => setBoardTheme(t)}
                className={`flex-1 py-2 rounded text-sm font-semibold capitalize transition-colors ${
                  boardTheme === t
                    ? 'bg-indigo-600 text-white'
                    : 'bg-[#1e1e36] text-[#b0b0d0] hover:bg-[#2a2a50]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {/* Online room UI */}
        {gameMode === 'hvo' && (
          <div className="flex flex-col gap-2 pt-1">
            <div className="h-px bg-[#2a2a46]" />
            {roomStage === 'lobby' && (
              <>
                <button
                  onClick={handleCreateRoom}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] hover:border-[#5555aa] text-base text-[#d4d4e8] font-medium transition-colors"
                >
                  Create Room
                </button>
                <div className="flex flex-col gap-1.5">
                  <input
                    value={roomCodeInput}
                    onChange={e => setRoomCodeInput(e.target.value.toUpperCase())}
                    maxLength={6}
                    placeholder="Room code"
                    className="w-full px-3 py-2 rounded-lg bg-[#252540] border border-[#3a3a5c] focus:border-[#5555aa] outline-none text-sm text-[#d4d4e8] uppercase tracking-widest placeholder:normal-case placeholder:tracking-normal placeholder:text-[#555577]"
                  />
                  <button
                    onClick={handleJoinRoom}
                    className="w-full px-4 py-2.5 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] hover:border-[#5555aa] text-base text-[#d4d4e8] font-medium transition-colors"
                  >
                    Join Room
                  </button>
                </div>
              </>
            )}
            {roomStage === 'waiting' && (
              <div className="text-sm text-[#b0b0d0]">
                <p className="mb-1">Share this code:</p>
                <p className="text-xl font-bold tracking-widest text-indigo-400 font-mono">{roomCode}</p>
                <button
                  onClick={() => navigator.clipboard.writeText(roomCode)}
                  className="mt-2 w-full px-4 py-2 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] text-sm text-[#d4d4e8] transition-colors"
                >
                  Copy Code
                </button>
              </div>
            )}
            {roomStage === 'active' && (
              <div className="text-sm">
                <p className="text-[#8888aa] mb-2">{roomInfo}</p>
                <button
                  onClick={handleLeaveRoom}
                  className="w-full px-4 py-2 rounded-lg bg-[#252540] hover:bg-[#33335a] border border-[#3a3a5c] text-sm text-[#d4d4e8] transition-colors"
                >
                  Leave Game
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Board Area ───────────────────────────────────────────────── */}
      <div className="flex flex-col items-center gap-3 flex-1 min-w-0">

        {/* Opponent bar (top) */}
        <div className="flex flex-col items-center gap-1.5 w-full px-4 py-3 bg-[#1a1a2e] rounded-xl text-center">
          <span className="text-base font-semibold text-[#e0e0f0]">
            {orientation === 'white' ? 'Black' : 'White'}
          </span>
          <div className="flex flex-wrap justify-center items-center gap-2 min-h-[32px]">
            {orientation === 'white' ? captureNodes.top : captureNodes.bot}
          </div>
        </div>

        {/* Board + promotion overlay */}
        <div className="relative w-full">
          <Chessboard
            options={{
              position: fen,
              boardOrientation: orientation,
              squareStyles,
              ...theme,
              canDragPiece,
              onPieceDrop,
              onSquareClick,
              onMouseOverSquare,
              onMouseOutSquare,
              animationDurationInMs: 150,
            }}
          />

          {/* Promotion modal */}
          {pendingPromo && (
            <div className="absolute inset-0 bg-black/70 flex items-center justify-center z-50 rounded">
              <div className="bg-[#1e1e36] border-2 border-[#4a4a7a] rounded-2xl p-6 text-center shadow-2xl">
                <p className="text-sm font-semibold text-[#c0c0e0] mb-4 tracking-wide">
                  Choose promotion piece
                </p>
                <div className="flex gap-3">
                  {(['q', 'r', 'b', 'n'] as const).map(p => {
                    const code = pendingPromo.color + p.toUpperCase();
                    return (
                      <button
                        key={p}
                        onClick={() => completePromotion(p)}
                        className="w-16 h-16 rounded-xl border-2 border-transparent hover:border-indigo-400 hover:bg-indigo-400/15 transition-all hover:scale-105"
                        style={{ backgroundImage: `url(${PIECE_IMG(code)})`, backgroundSize: '85%', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Player bar (bottom) */}
        <div className="flex flex-col items-center gap-1.5 w-full px-4 py-3 bg-[#1a1a2e] rounded-xl text-center">
          <span className="text-base font-semibold text-[#e0e0f0]">
            {orientation === 'white' ? 'White' : 'Black'}
          </span>
          <div className="flex flex-wrap justify-center items-center gap-2 min-h-[32px]">
            {orientation === 'white' ? captureNodes.bot : captureNodes.top}
          </div>
        </div>

        {/* Status bar */}
        <div className={`w-full px-5 py-3 rounded-lg text-base font-semibold text-center transition-all ${STATUS_STYLES[status.type]}`}>
          {status.text}
        </div>
      </div>

      {/* ── History Panel ────────────────────────────────────────────── */}
      <div
        className="flex flex-col w-96 shrink-0 bg-[#141428] rounded-2xl border border-[#2a2a46] p-8"
        style={{ maxHeight: 'calc(100vh - 40px)' }}
      >
        <h2 className="text-base font-bold uppercase tracking-widest text-[#8888aa] mb-6 pb-4 border-b border-[#2a2a46] text-center">
          Move History
        </h2>

        <div className="overflow-y-auto flex-1 [scrollbar-width:thin] [scrollbar-color:#3a3a5c_transparent]">
          <table className="w-full border-collapse ml-4">
            <thead>
              <tr>
                {['#', 'White', 'Black'].map(h => (
                  <th key={h} className={`text-left text-sm uppercase tracking-wider text-[#666688] py-2 sticky top-0 bg-[#141428] ${h === '#' ? 'pl-6 pr-4' : 'px-4'}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {historyRows.map((row, i) => (
                <tr key={i} className="hover:bg-white/[0.04]">
                  <td className="pl-6 pr-4 py-2 text-sm text-[#555577] w-14">{row.n}.</td>
                  <td className={`px-4 py-2 font-mono text-base min-w-[100px] ${
                    i === historyRows.length - 1 && moveHistory.length % 2 !== 0
                      ? 'text-white font-bold'
                      : 'text-[#b0b0d0]'
                  }`}>{row.white}</td>
                  <td className={`px-4 py-2 font-mono text-base ${
                    i === historyRows.length - 1 && moveHistory.length % 2 === 0 && row.black
                      ? 'text-white font-bold'
                      : 'text-[#b0b0d0]'
                  }`}>{row.black}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div ref={historyEndRef} />
        </div>
      </div>
    </div>
  );
}
