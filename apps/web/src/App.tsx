import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AppLayout } from './layouts/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { DashboardPage } from './pages/DashboardPage';
import { OrganizationsPage } from './pages/OrganizationsPage';
import { ProfilesPage } from './pages/ProfilesPage';
import { ProspectsPage } from './pages/ProspectsPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { ActivitiesPage } from './pages/ActivitiesPage';
import { CampaignsPage } from './pages/CampaignsPage';
import { CampaignNewPage } from './pages/CampaignNewPage';
import { CampaignDetailPage } from './pages/CampaignDetailPage';
import { ResearchPage } from './pages/ResearchPage';
import { RubricsPage } from './pages/RubricsPage';

export function App(): JSX.Element {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          <Route element={<ProtectedRoute />}>
            <Route element={<AppLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="organizations" element={<OrganizationsPage />} />
              <Route path="profiles" element={<ProfilesPage />} />
              <Route path="campaigns" element={<CampaignsPage />} />
              <Route path="campaigns/new" element={<CampaignNewPage />} />
              <Route path="campaigns/:campaignId" element={<CampaignDetailPage />} />
              <Route path="prospects" element={<ProspectsPage />} />
              <Route path="research" element={<ResearchPage />} />
              <Route path="rubrics" element={<RubricsPage />} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="activities" element={<ActivitiesPage />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
