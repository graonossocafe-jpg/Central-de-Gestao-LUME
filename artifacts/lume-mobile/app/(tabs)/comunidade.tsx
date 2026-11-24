import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { Page, Panel, Title, Body, Action, Tag } from "@/components/lume";
import { useColors } from "@/hooks/useColors";
import { router } from "expo-router";
export default function Community() {
  const c = useColors();
  return <Page eyebrow="Pertencimento" title="Caminhar com gente."><Panel><Ionicons name="people-outline" size={36} color={c.primary} /><Tag>Entrega futura · ainda não disponível</Tag><Title small>Conquistas que você escolhe compartilhar</Title><Body muted>O espaço comunitário e os grupos elegíveis serão liberados após confirmação do pacote e configuração dos conteúdos. Nenhuma tarefa ou conversa privada será publicada automaticamente.</Body><Body muted>Não há grupo de WhatsApp configurado nesta entrega.</Body></Panel><Action title="Ver meu acesso" secondary onPress={() => router.push("/perfil")} /></Page>;
}
