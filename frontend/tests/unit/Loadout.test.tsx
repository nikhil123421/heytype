import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Loadout from '../../src/components/lobby/Loadout';
import type { Inventory, Power, SetLoadoutAck } from '../../src/types/domain';

afterEach(cleanup);

const ALL_OWNED: Inventory = {
  PHANTOM_FINGERS: 1,
  SHADOW_FLICKER: 1,
  SUDDEN_SHIFT: 1,
  DOUBLE_TAP_CURSE: 1,
  MIRROR_CURSE: 1,
  EXORCISM: 2,
};

/** Wires the picker like the Lobby: the server ack becomes the loadout. */
function Harness({
  inventory = ALL_OWNED,
  initial = [] as Power[],
  send,
  disabled,
}: {
  inventory?: Inventory;
  initial?: Power[];
  send: (p: Power[]) => Promise<SetLoadoutAck>;
  disabled?: boolean;
}) {
  const [loadout, setLoadout] = useState<Power[]>(initial);
  return (
    <Loadout
      inventory={inventory}
      loadout={loadout}
      disabled={disabled}
      onOpenArmory={() => {}}
      onSetLoadout={async (p) => {
        const ack = await send(p);
        if (ack.ok) setLoadout(ack.loadout);
        return ack;
      }}
    />
  );
}

const okEcho = () => vi.fn(async (p: Power[]): Promise<SetLoadoutAck> => ({ ok: true, loadout: p }));
const pick = (p: string) => screen.getByTestId(`loadout-pick-${p}`);

describe('Loadout picker', () => {
  it('selects owned powers in order and shows the 1..4 shortcut preview', async () => {
    const send = okEcho();
    render(<Harness send={send} />);
    fireEvent.click(pick('EXORCISM'));
    await waitFor(() => expect(screen.getByTestId('loadout-slot-1')).toHaveTextContent('Exorcism'));
    fireEvent.click(pick('MIRROR_CURSE'));
    await waitFor(() => expect(screen.getByTestId('loadout-slot-2')).toHaveTextContent('Mirror Curse'));
    expect(send).toHaveBeenLastCalledWith(['EXORCISM', 'MIRROR_CURSE']);
    expect(screen.getByTestId('loadout-slot-1')).toHaveTextContent('1');
    expect(screen.getByTestId('loadout-slot-3')).toHaveTextContent('Empty');
    expect(screen.getByTestId('loadout-status-EXORCISM')).toHaveTextContent('Slot 1');
    expect(pick('EXORCISM')).toHaveAttribute('aria-checked', 'true');
  });

  it('deselects and closes the gap in the order', async () => {
    const send = okEcho();
    render(<Harness send={send} initial={['EXORCISM', 'MIRROR_CURSE', 'SUDDEN_SHIFT']} />);
    fireEvent.click(pick('EXORCISM'));
    await waitFor(() => expect(send).toHaveBeenCalledWith(['MIRROR_CURSE', 'SUDDEN_SHIFT']));
    await waitFor(() => expect(screen.getByTestId('loadout-slot-1')).toHaveTextContent('Mirror Curse'));
    expect(screen.getByTestId('loadout-slot-3')).toHaveTextContent('Empty');
  });

  it('refuses a fifth power without calling the server and says why in text', () => {
    const send = okEcho();
    render(<Harness send={send} initial={['EXORCISM', 'MIRROR_CURSE', 'SUDDEN_SHIFT', 'PHANTOM_FINGERS']} />);
    expect(screen.getByTestId('loadout-count')).toHaveTextContent('4 of 4');
    expect(screen.getByTestId('loadout-status-SHADOW_FLICKER')).toHaveTextContent('Loadout full');
    fireEvent.click(pick('SHADOW_FLICKER'));
    expect(send).not.toHaveBeenCalled();
    expect(pick('SHADOW_FLICKER')).toHaveAttribute('aria-checked', 'false');
  });

  it('refuses an unowned power without calling the server and says so in text', () => {
    const send = okEcho();
    render(<Harness send={send} />);
    expect(screen.getByTestId('loadout-status-BLOOD_TAX')).toHaveTextContent('Not owned');
    fireEvent.click(pick('BLOOD_TAX'));
    expect(send).not.toHaveBeenCalled();
  });

  it('drops a power from the preview when its charges ran out', () => {
    render(<Harness send={okEcho()} initial={['EXORCISM', 'BLOOD_TAX']} />);
    expect(screen.getByTestId('loadout-slot-1')).toHaveTextContent('Exorcism');
    expect(screen.getByTestId('loadout-slot-2')).toHaveTextContent('Empty');
  });

  it.each([
    ['LOADOUT_INVALID', /loadout was refused/i],
    ['NOT_IN_LOBBY', /only change in the lobby/i],
  ] as const)('shows the themed %s error and keeps the previous loadout', async (code, re) => {
    const send = vi.fn(
      async (): Promise<SetLoadoutAck> => ({ ok: false, error_code: code, message: 'server text' }),
    );
    render(<Harness send={send} initial={['EXORCISM']} />);
    fireEvent.click(pick('MIRROR_CURSE'));
    expect(await screen.findByRole('alert')).toHaveTextContent(re);
    expect(screen.getByTestId('loadout-slot-1')).toHaveTextContent('Exorcism');
    expect(screen.getByTestId('loadout-slot-2')).toHaveTextContent('Empty');
  });

  it('shows an error when the connection fails and clears it on the next attempt', async () => {
    const send = vi
      .fn<(p: Power[]) => Promise<SetLoadoutAck>>()
      .mockRejectedValueOnce(new Error('no ack'))
      .mockImplementation(async (p) => ({ ok: true, loadout: p }));
    render(<Harness send={send} />);
    fireEvent.click(pick('EXORCISM'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not changed/i);
    fireEvent.click(pick('EXORCISM'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('does nothing while the lobby is locked', () => {
    const send = okEcho();
    render(<Harness send={send} disabled />);
    fireEvent.click(pick('EXORCISM'));
    expect(send).not.toHaveBeenCalled();
  });

  it('is keyboard operable: choices are checkboxes reachable by Tab and toggled by click/Space', () => {
    render(<Harness send={okEcho()} />);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(10);
    for (const b of boxes) expect(b).not.toHaveAttribute('tabindex', '-1');
    expect(boxes[0].tagName).toBe('BUTTON');
  });
});
