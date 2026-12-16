import { lazy, Suspense, useEffect, type ComponentType } from "react"
import { Toaster } from "./components/ui/toaster"
import { Toaster as Sonner } from "./components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { HashRouter, Routes, Route, useLocation } from "react-router-dom"
import { ThemeProvider } from "next-themes"

import Navigation from "./components/Navigation"
import { LanguageProvider } from "./contexts/LanguageContext"
import ProfileGuard from "./components/ProfileGuard"
import RequireAuth from "./components/RequireAuth"
import RequireAdmin from "./components/RequireAdmin"

function lazyPage(load: () => Promise<{ default: ComponentType<any> }>) {
  return lazy(() =>
    load()
      .then((page) => {
        sessionStorage.removeItem("reloadedForUpdate")
        return page
      })
      .catch((error) => {
        if (sessionStorage.getItem("reloadedForUpdate")) throw error
        sessionStorage.setItem("reloadedForUpdate", "1")
        window.location.reload()
        return new Promise<never>(() => {})
      })
  )
}

const Profile = lazyPage(() => import("./pages/Profile"))
const ChangePassword = lazyPage(() => import("./pages/ChangePassword"))
const Dashboard = lazyPage(() => import("./pages/Dashboard"))
const VitalsTracker = lazyPage(() => import("./pages/VitalsTracker"))
const Education = lazyPage(() => import("./pages/Education"))
const SelfCheck = lazyPage(() => import("./pages/SelfCheck"))
const Exercise = lazyPage(() => import("./pages/Exercise"))
const Medication = lazyPage(() => import("./pages/Medication"))
const Contact = lazyPage(() => import("./pages/Contact"))
const NotFound = lazyPage(() => import("./pages/NotFound"))
const Login = lazyPage(() => import("./pages/Login"))
const SymptomChecker = lazyPage(() => import("./pages/SymptomChecker"))
const AuthCallback = lazyPage(() => import("./pages/AuthCallback"))
const DebugVitals = lazyPage(() => import("./pages/DebugVitals"))
const WaterSalt = lazyPage(() => import("./pages/WaterSalt"))
const AdminLogin = lazyPage(() => import("./pages/admin/AdminLogin"))
const PatientList = lazyPage(() => import("./pages/admin/PatientList"))
const PatientDetail = lazyPage(() => import("./pages/admin/PatientDetail"))
const AdminDashboard = lazyPage(() => import("./pages/AdminDashboard"))
const AdminAlerts = lazyPage(() => import("./pages/admin/AdminAlerts"))
const AdminReports = lazyPage(() => import("./pages/admin/AdminReports"))
const AdminSettings = lazyPage(() => import("./pages/admin/AdminSettings"))

const ENABLE_DEBUG = (import.meta as any).env?.VITE_ENABLE_DEBUG === "1"
const queryClient = new QueryClient()

const pageLoading = <div className="p-6 text-muted-foreground">Loading...</div>

const protectedPage = (node: React.ReactNode) => (
  <RequireAuth>
    <ProfileGuard>
      <Suspense fallback={pageLoading}>{node}</Suspense>
    </ProfileGuard>
  </RequireAuth>
)

function AdminShell({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      void Promise.allSettled([
        import("./pages/AdminDashboard"),
        import("./pages/admin/PatientList"),
        import("./pages/admin/PatientDetail"),
        import("./pages/admin/AdminAlerts"),
        import("./pages/admin/AdminReports"),
        import("./pages/admin/AdminSettings"),
      ])
    }, 1500)
    return () => clearTimeout(timer)
  }, [])
  return <Suspense fallback={pageLoading}>{children}</Suspense>
}

const adminPage = (node: React.ReactNode) => (
  <RequireAdmin>
    <AdminShell>{node}</AdminShell>
  </RequireAdmin>
)

function PageTheme({ children }: { children: React.ReactNode }) {
  const isAdmin = useLocation().pathname.startsWith("/admin")
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem forcedTheme={isAdmin ? "light" : undefined}>
      {children}
    </ThemeProvider>
  )
}

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <HashRouter>
          <PageTheme>
            <TooltipProvider>
              <Toaster />
              <Sonner />

              <Suspense fallback={pageLoading}>
                <Routes>
                  {/* Auth */}
                  <Route path="/login" element={<Login />} />
                  <Route path="/auth/callback" element={<AuthCallback />} />

                  {/* Admin */}
                  <Route path="/admin/login" element={<AdminLogin />} />
                  <Route path="/admin/dashboard" element={adminPage(<AdminDashboard />)} />
                  <Route path="/admin/patients" element={adminPage(<PatientList />)} />
                  <Route path="/admin/patient/:id" element={adminPage(<PatientDetail />)} />
                  <Route path="/admin/alerts" element={adminPage(<AdminAlerts />)} />
                  <Route path="/admin/reports" element={adminPage(<AdminReports />)} />
                  <Route path="/admin/settings" element={adminPage(<AdminSettings />)} />

                  {/* Patient App */}
                  <Route element={<Navigation />}>
                    <Route path="/" element={protectedPage(<Dashboard />)} />
                    <Route path="/dashboard" element={protectedPage(<Dashboard />)} />
                    <Route
                      path="/profile"
                      element={
                        <RequireAuth>
                          <Profile />
                        </RequireAuth>
                      }
                    />
                    <Route
                      path="/change-password"
                      element={
                        <RequireAuth>
                          <ChangePassword />
                        </RequireAuth>
                      }
                    />

                    <Route path="/exercise" element={protectedPage(<Exercise />)} />
                    <Route path="/self-check" element={protectedPage(<SelfCheck />)} />
                    <Route path="/medication" element={protectedPage(<Medication />)} />
                    <Route path="/vitals" element={protectedPage(<VitalsTracker />)} />
                    <Route path="/ai-assistant" element={protectedPage(<SymptomChecker />)} />
                    <Route path="/education" element={protectedPage(<Education />)} />
                    <Route path="/help-support" element={protectedPage(<Contact />)} />
                    <Route path="/contact" element={protectedPage(<Contact />)} />
                    <Route path="/water-salt" element={protectedPage(<WaterSalt />)} />
                    <Route path="/water-diet" element={protectedPage(<WaterSalt />)} />

                    {ENABLE_DEBUG && (
                      <>
                        <Route
                          path="/debug-vitals"
                          element={
                            <RequireAuth>
                              <DebugVitals />
                            </RequireAuth>
                          }
                        />
                        <Route
                          path="/debug/vitals"
                          element={
                            <RequireAuth>
                              <DebugVitals />
                            </RequireAuth>
                          }
                        />
                      </>
                    )}
                  </Route>

                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </TooltipProvider>
          </PageTheme>
        </HashRouter>
      </LanguageProvider>
    </QueryClientProvider>
  )
}

export default App
