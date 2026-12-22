import { createBrowserRouter, Navigate } from 'react-router';
import { AppShell } from './shell/AppShell';
import { GuestOnly, RequireAuth, RequireRole } from '@/features/auth/guards';
import { homeFor, useAuth } from '@/features/auth/AuthProvider';
import { LoginPage } from '@/features/auth/LoginPage';
import { ForgotPasswordPage, ResetPasswordPage, VerifyChannelPage, VerifyEmailPage } from '@/features/auth/TokenPages';
import { ConsentGate } from '@/features/consent/ConsentGate';
import { TodayPage } from '@/features/today/TodayPage';
import { NotFoundPage, PrivacyPage } from '@/pages/PublicPages';

function Home() {
  const { user } = useAuth();
  return <Navigate to={homeFor(user?.role)} replace />;
}

export const router = createBrowserRouter([
  { path: '/privacy', element: <PrivacyPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/verify-channel', element: <VerifyChannelPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  {
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', lazy: () => import('@/features/auth/RegisterPage').then((m) => ({ Component: m.RegisterPage })) },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <Home /> },
          {
            element: <RequireRole roles={['patient']} />,
            children: [
              {
                element: <ConsentGate />,
                children: [
                  { path: '/today', element: <TodayPage /> },
                  { path: '/course', lazy: () => import('@/features/course/CoursePage').then((m) => ({ Component: m.CoursePage })) },
                  { path: '/course/new', lazy: () => import('@/features/course/NewPrescriptionPage').then((m) => ({ Component: m.NewPrescriptionPage })) },
                  { path: '/course/:id', lazy: () => import('@/features/course/PrescriptionDetailPage').then((m) => ({ Component: m.PrescriptionDetailPage })) },
                  { path: '/check', lazy: () => import('@/features/check/CheckPage').then((m) => ({ Component: m.CheckPage })) },
                  { path: '/check/:id', lazy: () => import('@/features/check/CheckPage').then((m) => ({ Component: m.CheckDetailPage })) },
                  { path: '/history', lazy: () => import('@/features/history/HistoryPage').then((m) => ({ Component: m.HistoryPage })) },
                ],
              },
            ],
          },
          { element: <RequireRole roles={['patient', 'caregiver']} />, children: [{ path: '/care', lazy: () => import('@/features/care/CarePage').then((m) => ({ Component: m.CarePage })) }] },
          { element: <RequireRole roles={['patient', 'caregiver']} />, children: [{ path: '/notifications', lazy: () => import('@/features/notifications/NotificationsPage').then((m) => ({ Component: m.NotificationsPage })) }] },
          { element: <RequireRole roles={['caregiver']} />, children: [{ path: '/care/patients/:id', lazy: () => import('@/features/care/CaregiverPatientPage').then((m) => ({ Component: m.CaregiverPatientPage })) }] },
          {
            element: <RequireRole roles={['admin']} />,
            children: [
              { path: '/admin', element: <Navigate to="/admin/sync" replace /> },
              { path: '/admin/sync', lazy: () => import('@/features/admin/AdminSyncPage').then((m) => ({ Component: m.AdminSyncPage })) },
              { path: '/admin/mapping', lazy: () => import('@/features/admin/AdminMappingPage').then((m) => ({ Component: m.AdminMappingPage })) },
              { path: '/admin/rules', lazy: () => import('@/features/admin/AdminRulesPage').then((m) => ({ Component: m.AdminRulesPage })) },
            ],
          },
          {
            path: '/settings',
            lazy: () => import('@/features/settings/SettingsLayout').then((m) => ({ Component: m.SettingsLayout })),
            children: [
              { index: true, element: <Navigate to="/settings/profile" replace /> },
              { path: 'profile', lazy: () => import('@/features/settings/ProfilePage').then((m) => ({ Component: m.ProfilePage })) },
              {
                element: <RequireRole roles={['patient']} />,
                children: [{ element: <ConsentGate />, children: [{ path: 'health', lazy: () => import('@/features/settings/HealthProfilePage').then((m) => ({ Component: m.HealthProfilePage })) }] }],
              },
              { element: <RequireRole roles={['patient', 'caregiver']} />, children: [{ path: 'channels', lazy: () => import('@/features/settings/ChannelsPage').then((m) => ({ Component: m.ChannelsPage })) }] },
              { path: 'privacy', lazy: () => import('@/features/settings/PrivacyPage').then((m) => ({ Component: m.PrivacySettingsPage })) },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
