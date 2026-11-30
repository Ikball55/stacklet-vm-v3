function login() {
  const messages = [
    "🔓 Unlocking the secrets of the universe...",
    "🕵️ Validating your coolness factor...",
    "🚀 Launching into the mainframe...",
    "🎩 Performing authentication magic...",
    "🌈 Sprinkling login fairy dust...",
    "🎯 Credentials on point!",
    "✨ Welcome back, you magnificent human!"
  ];
  
  let step = 0;
  const interval = setInterval(() => {
    if (step < messages.length) {
      console.log(messages[step]);
      step++;
    } else {
      clearInterval(interval);
      console.log("🎉 Login successful! Go forth and conquer!");
    }
  }, 800);
}

login();