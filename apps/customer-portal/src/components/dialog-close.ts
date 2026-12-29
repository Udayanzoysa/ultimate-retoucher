/**
 * The two close events of a modal, so that it is on screen exactly while its owner holds it open. `close` tells the
 * owner; nothing closes while a request is `sending`. Chrome lets a page refuse only the first Escape: a second one
 * closes the dialog by itself, so then it is shown again, or its owner is told.
 */
export function closeHandlers(sending: boolean, close: () => void) {
  return {
    onCancel(event: { preventDefault(): void }) {
      event.preventDefault();
      if (!sending) close();
    },
    onClose(event: { currentTarget: { showModal(): void } }) {
      if (sending) event.currentTarget.showModal();
      else close();
    },
  };
}
