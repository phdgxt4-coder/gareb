import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import Home from "./pages/Home";
import Chat from "./pages/Chat";
import NotFound from "./pages/NotFound";

export default function App() {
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
