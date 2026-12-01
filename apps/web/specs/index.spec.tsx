import React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('next-auth/react', () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
  signIn: jest.fn(),
  signOut: jest.fn(),
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));

jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));

jest.mock('../src/components/site-header', () => ({
  SiteHeader: () => <header>Starter</header>,
}));

import Page from '../src/app/page';

describe('Page', () => {
  it('renders the starter heading', () => {
    render(<Page />);
    expect(
      screen.getByRole('heading', { name: 'Starter' }),
    ).toBeInTheDocument();
  });
});
