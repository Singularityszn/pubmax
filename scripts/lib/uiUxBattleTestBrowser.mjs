export const UI_UX_CHROMIUM_ARGS = Object.freeze([
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
]);

export function uiUxChromiumLaunchOptions(channel) {
  if (channel !== undefined && channel !== "chrome") {
    throw new Error("UI_UX_BROWSER_CHANNEL must be chrome when set");
  }
  return {
    headless: true,
    ...(channel ? { channel } : {}),
    args: UI_UX_CHROMIUM_ARGS,
  };
}

export function uiUxChromiumProjectUse(channel) {
  const options = uiUxChromiumLaunchOptions(channel);
  return {
    ...(options.channel ? { channel: options.channel } : {}),
    launchOptions: { args: options.args },
  };
}

export async function launchProofBrowser(chromium, channel) {
  const launch = selected => chromium.launch({
    ...uiUxChromiumLaunchOptions(selected),
    // The proof command needs to stop its server and remove partial evidence first.
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  try {
    return await launch(channel);
  } catch (error) {
    // The cache may contain full Chromium but lack Playwright's headless shell.
    if (channel !== undefined || !error.message?.includes("Executable doesn't exist at")) throw error;
    console.warn("The Playwright executable is missing. Trying installed Google Chrome.");
    return launch("chrome");
  }
}
