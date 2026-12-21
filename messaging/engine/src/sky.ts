// The yard's sky word is Home Assistant's weather condition (met.no symbol
// codes): mostly plain words, a few run together or joined by hyphens. Say
// each as a person would; an unknown code falls back to hyphens as spaces.
const SKY_WORDS: Record<string, string> = {
  "partlycloudy": "partly cloudy",
  "clear-night": "clear night",
  "lightning-rainy": "thunderstorms",
  "snowy-rainy": "sleet",
  "windy-variant": "windy and cloudy",
  "exceptional": "wild weather",
};

export function skyWords(code: string): string {
  const key = code.trim().toLowerCase();
  return SKY_WORDS[key] ?? key.replace(/-/g, " ");
}
