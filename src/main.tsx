import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/legacy.css";
import "./styles.css";
import "./styles/design-system.css";
import "./styles/navigation.css";
import "./styles/refinement.css";
import "./styles/system.css";
import "./styles/screens.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
