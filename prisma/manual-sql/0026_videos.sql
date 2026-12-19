-- V2, área VID (vídeos do YouTube nos lugares). 19/12/2026. Rodar à mão; pode repetir.
-- A Sol guarda só o código de 11 letras do vídeo, nunca um endereço livre. Título e canal são digitados
-- por quem cadastra (a Sol não consulta o YouTube). O vídeo só aparece para os outros depois da
-- aprovação da equipe (RA-VID-07, RA-V2-05).
-- origem: 'criador' (influencer aprovado; phone = dono) ou 'equipe' (curadoria; phone fica vazio).
-- estados: analise → aprovado | recusado; "retirado" quando a equipe tira do ar. Vídeo denunciado volta
-- para "analise" (VID-03.2) com denunciado_em preenchido.
-- idioma: código curto informado pela equipe (RA-VID-11). restricao_idade: a equipe marca; menor não vê (RA-VID-09).
-- indisponivel: marcado para retirada, aparece como "Vídeo indisponível" (RA-VID-06).
-- toques: quantas vezes tocaram em "Assistir" na Sol (RA-VID-10); é só um número, sem dizer quem tocou.
create table if not exists public.sol_videos (
  id               bigserial primary key,
  phone            text,
  origem           text not null default 'criador',
  youtube_id       text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  lugar_chave      text not null,
  lugar            text not null,
  cidade           text not null,
  titulo           text not null,
  canal            text not null,
  idioma           text,
  parceria_paga    boolean not null default false,
  restricao_idade  boolean not null default false,
  estado           text not null default 'analise' check (estado in ('analise', 'aprovado', 'recusado', 'retirado')),
  motivo           text,
  ordem            integer not null default 0,
  toques           integer not null default 0,
  indisponivel     boolean not null default false,
  denunciado_em    timestamptz,
  conferido_em     timestamptz,
  criado_em        timestamptz not null default now(),
  decidido_em      timestamptz,
  decidido_por     text,
  unique (youtube_id, lugar_chave)
);
create index if not exists sol_videos_lugar_idx on public.sol_videos (lugar_chave) where estado = 'aprovado';
create index if not exists sol_videos_estado_idx on public.sol_videos (estado);
create index if not exists sol_videos_phone_idx on public.sol_videos (phone);
alter table public.sol_videos enable row level security;

-- Vídeo denunciado some para quem denunciou (RA-V2-04)
create table if not exists public.sol_videos_ocultos (
  video_id  bigint not null references public.sol_videos (id) on delete cascade,
  phone     text not null,
  primary key (video_id, phone)
);
alter table public.sol_videos_ocultos enable row level security;
