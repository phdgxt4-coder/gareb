import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import Home from "./pages/Home";
import Chat from "./pages/Chat";
import NotFound from "./pages/NotFound";
import Moved from "./pages/Moved";
import { isOldHost } from "./lib/host";

export default function App() {
  // Old addresses never dead-end: they explain the move and carry the path across.
  if (isOldHost()) return <ErrorBoundary><Moved /></ErrorBoundary>;
  return (
    <ErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/c/:roomId">{params => <Chat roomId={params.roomId} />}</Route>
        <Route path="/:roomNumber">{params => /^\d{1,12}$/.test(params.roomNumber) ? <Chat roomId={params.roomNumber} /> : <NotFound />}</Route>
        <Route path="/404" component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </ErrorBoundary>
  );
}
