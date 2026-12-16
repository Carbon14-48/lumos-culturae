export function mediaLayout(item) {
  const images = item.images ?? [];
  return {
    main: images.find((image) => image.role === 'primary'),
    annexes: images.filter((image) => image.role === 'annex'),
  };
}
