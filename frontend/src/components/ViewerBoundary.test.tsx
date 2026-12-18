import { afterEach, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ViewerBoundary from './ViewerBoundary';

afterEach(cleanup);

it('shows the original link and a Close action when the viewer cannot be loaded', () => {
  const error = spyOn(console, 'error').mockImplementation(() => {});
  let closed = 0;
  function Failed(): null {
    throw new Error('the chunk failed');
  }

  render(
    <ViewerBoundary
      original="http://localhost:3000/documents/x/file"
      onClose={() => {
        closed += 1;
      }}
    >
      <Failed />
    </ViewerBoundary>,
  );

  expect(screen.getByRole('alertdialog').textContent).toContain(
    'The viewer could not be loaded.',
  );
  expect(
    screen.getByRole('link', { name: 'Open original' }).getAttribute('href'),
  ).toBe('http://localhost:3000/documents/x/file');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(closed).toBe(1);
  error.mockRestore();
});
