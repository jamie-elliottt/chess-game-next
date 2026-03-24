import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Chess',
  description: 'Chess game with AI and online multiplayer',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen flex items-center justify-center p-5">
        {children}
      </body>
    </html>
  );
}
