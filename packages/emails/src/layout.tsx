import {
  Body,
  Button,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';

export const SITE_NAME = 'Vitrine';

export const colors = {
  ink: '#18181b',
  muted: '#52525b',
  line: '#e4e4e7',
  page: '#f4f4f5',
  brand: '#18181b',
};

export const styles = {
  body: {
    backgroundColor: colors.page,
    margin: 0,
    padding: '24px 0',
    fontFamily: 'Helvetica, Arial, sans-serif',
  },
  container: {
    backgroundColor: '#ffffff',
    maxWidth: '560px',
    margin: '0 auto',
    padding: '32px',
    borderRadius: '8px',
  },
  brand: {
    fontSize: '20px',
    fontWeight: 700,
    letterSpacing: '0.04em',
    color: colors.brand,
    margin: '0 0 24px',
  },
  title: { fontSize: '22px', lineHeight: '30px', color: colors.ink, margin: '0 0 12px' },
  paragraph: { fontSize: '15px', lineHeight: '24px', color: colors.ink, margin: '0 0 12px' },
  muted: { fontSize: '13px', lineHeight: '20px', color: colors.muted, margin: '0 0 8px' },
  button: {
    backgroundColor: colors.brand,
    color: '#ffffff',
    fontSize: '15px',
    padding: '12px 20px',
    borderRadius: '6px',
    textDecoration: 'none',
  },
  hr: { borderColor: colors.line, margin: '24px 0' },
} satisfies Record<string, CSSProperties>;

export interface LayoutProps {
  /** Texto que o programa de e-mail mostra ao lado do assunto. */
  preview: string;
  title: string;
  /** Link principal do e-mail (o pedido, ou o carrinho). */
  action: { label: string; href: string };
  children: ReactNode;
}

export function Layout({ preview, title, action, children }: LayoutProps) {
  return (
    <Html lang="pt-BR">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Text style={styles.brand}>{SITE_NAME}</Text>
          <Text style={styles.title}>{title}</Text>
          {children}
          <Section style={{ margin: '24px 0 0' }}>
            <Button href={action.href} style={styles.button}>
              {action.label}
            </Button>
          </Section>
          <Text style={{ ...styles.muted, margin: '16px 0 0' }}>
            Se o botão não abrir, copie este endereço: <Link href={action.href}>{action.href}</Link>
          </Text>
          <Hr style={styles.hr} />
          <Footer />
        </Container>
      </Body>
    </Html>
  );
}

function Footer() {
  return (
    <>
      <Text style={styles.muted}>
        {`${SITE_NAME} · marketplace de moda com várias lojas. Você recebeu este e-mail porque fez ou recebeu um pedido na ${SITE_NAME}.`}
      </Text>
      <Text style={styles.muted}>
        É uma mensagem automática sobre o seu pedido: não responda a este e-mail.
      </Text>
    </>
  );
}

export function Paragraph({ children }: { children: ReactNode }) {
  return <Text style={styles.paragraph}>{children}</Text>;
}
