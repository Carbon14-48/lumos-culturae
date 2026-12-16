export const spoilerMarker = '||';
const spoilerPattern = /\|\|([\s\S]*?)\|\|/g;

export const findSpoilers = (text) => text.matchAll(spoilerPattern);
export const splitSpoilers = (text) => (text ?? '').split(spoilerPattern);
export const hasQuiz = (memory) => memory.quizEnabled !== false && !!memory.quiz?.length;

export function readDescription(text, mask = null) {
  return splitSpoilers(text).map((part, index) => index % 2 ? (mask ?? part) : part).join('');
}
