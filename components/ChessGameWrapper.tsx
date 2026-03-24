'use client';

import dynamic from 'next/dynamic';

const ChessGame = dynamic(() => import('./ChessGame'), { ssr: false });

export default function ChessGameWrapper() {
  return <ChessGame />;
}
