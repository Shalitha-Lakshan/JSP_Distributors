import { QueryClient } from "@tanstack/react-query";

// Shared TanStack Query client so logout / 401 handlers and root layout clear the exact same cache
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false
    },
    mutations: {
      retry: false
    }
  }
});

