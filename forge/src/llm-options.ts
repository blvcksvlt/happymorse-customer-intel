// Newer Claude models on Forge LLMs reject `temperature` and `top_p`, and the whole call fails if
// either is sent. Only older models get a temperature.
// https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api-reference/
const noSampling = /^claude-(opus-4-[78]|opus-5|sonnet-5|haiku-5)/;

export function samplingFor(model: string, temperature: number): { temperature?: number } {
  return noSampling.test(model) ? {} : { temperature };
}
