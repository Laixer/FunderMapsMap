// v-modal on a <dialog class="backdrop">: a card over the whole map, open for as long as it is on the page. The browser
// keeps the keyboard and a screen reader inside it, and gives the focus back to where it was when it goes.
export const vModal = {
  mounted: (el: HTMLDialogElement) => el.showModal(),
  beforeUnmount: (el: HTMLDialogElement) => el.close(),
};
