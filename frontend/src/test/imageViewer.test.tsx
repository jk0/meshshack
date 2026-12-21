import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ImageViewer } from '../components/ImageViewer';

function renderViewer() {
  render(
    <ImageViewer url="https://example.com/a.png" src="https://example.com/a.png" alt="Pic">
      <img src="https://example.com/a.png" alt="Pic" />
    </ImageViewer>
  );
  return screen.getByRole('link');
}

describe('ImageViewer', () => {
  it('opens the picture full size on a plain click, and closes on Escape', () => {
    fireEvent.click(renderViewer());
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getAllByAltText('Pic')).toHaveLength(2);
    expect(screen.getByTitle('Open original').getAttribute('href')).toBe(
      'https://example.com/a.png'
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes when the darkened page is clicked', () => {
    fireEvent.click(renderViewer());
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('follows the link on a modified click', () => {
    const link = renderViewer();
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
