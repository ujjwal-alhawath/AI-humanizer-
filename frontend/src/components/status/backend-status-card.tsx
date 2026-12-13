"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Server } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchBackendHealth, getApiBaseUrl } from "@/lib/api-client";
import type { DependencyStatus, HealthCheckData } from "@/types/api";

type FetchState =
  | { kind: "loading" }
  | { kind: "ready"; data: HealthCheckData }
  | { kind: "error"; message: string };

function formatModuleLabel(status: DependencyStatus): string {
  return status.replaceAll("_", " ");
}

export function BackendStatusCard() {
  const [state, setState] = useState<FetchState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    async function loadInitialHealth() {
      try {
        const data = await fetchBackendHealth(controller.signal);
        setState({ kind: "ready", data });
      } catch (error) {
        if (controller.signal.aborted) return;
        const message =
          error instanceof Error ? error.message : "Unable to reach backend API";
        setState({ kind: "error", message });
      }
    }

    void loadInitialHealth();
    return () => controller.abort();
  }, []);

  async function handleRefresh() {
    setState({ kind: "loading" });
    try {
      const data = await fetchBackendHealth();
      setState({ kind: "ready", data });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to reach backend API";
      setState({ kind: "error", message });
    }
  }

  return (
    <Card className="border-border/80 shadow-xs">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Server className="size-4 text-muted-foreground" />
          Backend API Health
        </CardTitle>
        <CardDescription className="font-mono text-xs">
          {getApiBaseUrl() ? `GET ${getApiBaseUrl()}/health` : "GET /health (API URL not configured)"}
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleRefresh()}
            disabled={state.kind === "loading"}
          >
            <RefreshCw
              className={`size-3.5 ${state.kind === "loading" ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {state.kind === "loading" && (
          <p className="text-sm text-muted-foreground">
            Checking backend health endpoint...
          </p>
        )}

        {state.kind === "error" && (
          <div className="flex flex-col gap-2">
            <Badge variant="destructive">Offline / Unreachable</Badge>
            <p className="text-xs text-muted-foreground">
              {state.message}. Start the Express backend on port 5000 and click Refresh.
            </p>
          </div>
        )}

        {state.kind === "ready" && (
          <div className="grid gap-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default">Status: {state.data.status.toUpperCase()}</Badge>
              <Badge variant="secondary">Env: {state.data.environment}</Badge>
              <Badge variant="outline">v{state.data.version}</Badge>
              <Badge variant="outline">Uptime: {state.data.uptimeSeconds}s</Badge>
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/40 p-3 text-xs sm:grid-cols-3">
              <div>
                <span className="text-muted-foreground">Database: </span>
                <span className="font-medium capitalize">
                  {formatModuleLabel(state.data.modules.database)}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">AI Service: </span>
                <span className="font-medium capitalize">
                  {formatModuleLabel(state.data.modules.aiService)}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">Payments: </span>
                <span className="font-medium capitalize">
                  {formatModuleLabel(state.data.modules.payments)}
                </span>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
