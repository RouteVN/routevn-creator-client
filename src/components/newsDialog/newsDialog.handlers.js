// Escape and the phones' Back leave an open post first, then close the news.
export const handleDialogClose = ({ refs, dispatchEvent }) => {
  if (refs.newsBrowser.goBack()) return;
  dispatchEvent(new CustomEvent("close"));
};

export const handleNewsClose = ({ dispatchEvent }) => {
  dispatchEvent(new CustomEvent("close"));
};
