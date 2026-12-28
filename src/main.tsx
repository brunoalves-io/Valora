import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { markRefusedFields } from "./components/ui/formFocus";
import { startTheme } from "./lib/theme";
import "./styles.css";
import "./styles/design-system.css";
import "./styles/navigation.css";
import "./styles/refinement.css";
import "./styles/system.css";
import "./styles/screens.css";

// Enter held down is one press: it does not go on to answer what opened, or came to have the focus, with it.
window.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !event.repeat || event.target instanceof HTMLTextAreaElement) return;
  event.preventDefault();
  event.stopPropagation();
}, true);

startTheme();
markRefusedFields();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
