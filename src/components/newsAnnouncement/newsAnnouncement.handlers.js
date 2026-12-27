export const handleCoverError = ({ store, render }) => {
  store.setCoverBroken();
  render();
};
