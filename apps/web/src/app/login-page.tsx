import { ThemeToggle } from '@nocoo/basalt';
import { ProjectLinks } from '@nocoo/basalt/components/app-header';
import { LoginBadge, LoginProviderButton, LoginScreen } from '@nocoo/basalt/components/login-badge';
import { Navigate, useSearchParams } from 'react-router';
import LoadingScreen from '@/components/loading-screen';
import { useMe } from '@/hooks/use-me';
import { googleStartUrl, loginErrorMessage } from '@/lib/login-vm';

const APP_VERSION = '0.6.15';

export default function LoginPage() {
  const [params] = useSearchParams();
  const { data: user, isLoading } = useMe();
  const error = loginErrorMessage(params.get('error'));
  const startUrl = googleStartUrl(params.get('from'));
  if (isLoading) return <LoadingScreen />;
  if (user?.authenticated) return <Navigate to="/" replace />;

  return (
    <LoginScreen
      actions={
        <>
          <ProjectLinks github="nocoo/fundly" hexly="fundly" name="Fundly" />
          <ThemeToggle
            aria-label="切换主题"
            labels={{
              light: '切换为浅色主题',
              dark: '切换为深色主题',
              system: '跟随系统主题',
            }}
          />
        </>
      }
      footer={
        <>
          © {new Date().getFullYear()} Fundly · 基金与宏观研究 · v{APP_VERSION}
        </>
      }
    >
      <LoginBadge
        brandName="Fundly"
        brandLogo={
          <img
            src="/logo-128.png"
            alt=""
            width={18}
            height={18}
            className="size-[18px] shrink-0 object-contain"
          />
        }
        roleLabel="RESEARCH"
        mark={
          <img
            src="/logo-128.png"
            alt=""
            width={48}
            height={48}
            className="size-12 object-contain"
          />
        }
        title="登录研究工作台"
        subtitle="使用已授权的 Google 账号继续"
        error={error}
        status="Google OAuth · 仅限授权账号"
        statusTone="success"
      >
        <LoginProviderButton provider="google" href={startUrl}>
          使用 Google 登录
        </LoginProviderButton>
      </LoginBadge>
    </LoginScreen>
  );
}
