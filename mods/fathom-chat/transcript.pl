# Reads the conversation of a Claude Code that runs in a terminal, for chat.js. Prints one JSON
# object per line.
#
#   find <terminal id>                        {pid, config}: the Claude Code of a Herdr terminal (Linux)
#   read <config> <pid> <session> <offset> [<folder>]
#                                             a first line {session, offset, start, cwd, newline}, then
#                                             what the transcript holds past the offset, once there
#                                             is any; newline: Enter is set not to send. Pictures
#                                             go into the folder and are told by their file's name
#                                             <session>/subagents/<id> reads that subagent's own
#   agents <config> <pid> <session> <key>     the session's subagents, once they differ from the
#                                             key's: {key}, then {id, name, about, color, tool,
#                                             teammate, working, doing} each, the latest first
#   history <config>                          the prompts typed in all sessions, oldest first, as
#                                             history.jsonl has them, long pastes filled in
#   on <machine> <folder> <mode> ...          one of the above run on another machine, its pictures
#                                             put into the folder here
#   keep <folder> <file>...                   copies pictures into the folder: {file} for each
#
# Claude Code keeps sessions/<pid>.json in its config folder, with the session it shows now, and the
# session's transcript in projects/<folder>/<session>.jsonl. An offset below zero starts that many
# bytes before the end.
use strict;
use warnings;
use JSON::PP;
use Digest::MD5 qw(md5_hex);
use MIME::Base64;

my $json = JSON::PP->new->utf8->canonical->allow_nonref;
my $plain = JSON::PP->new->canonical->allow_nonref;    # characters, for text put inside other JSON
$| = 1;
binmode STDOUT;
sub say_json { print $json->encode($_[0]), "\n" }
sub slurp { open my $f, '<:raw', $_[0] or return undef; local $/; my $s = <$f>; close $f; $s }
sub session { my $s = slurp("$_[0]/sessions/$_[1].json"); $s ? eval { $json->decode($s) } : undef }

# A picture's width and height, or nothing.
sub size_of {
  local $_ = shift;
  return unpack 'x16NN', $_ if /^\x89PNG/ && length > 24;
  return unpack 'x6vv', $_ if /^GIF8/ && length > 10;
  return map { 1 + unpack 'V', "$_\0" } unpack 'x24a3a3', $_ if /^RIFF....WEBPVP8X/s;
  return map { $_ & 0x3fff } unpack 'x26vv', $_ if /^RIFF....WEBPVP8 /s;
  return map { 1 + ($_ & 0x3fff) } map { ($_, $_ >> 14) } unpack 'x21V', $_ if /^RIFF....WEBPVP8L/s;
  # A JPEG is a row of segments; the one that starts the frame holds them.
  return unless /^\xff\xd8/;
  for (my $at = 2; $at + 9 < length;) {
    my ($mark, $long, $height, $width) = unpack "x${at}xCnxnn", $_;
    return ($width, $height) if $mark >= 0xc0 && $mark <= 0xcf && $mark != 0xc4 && $mark != 0xc8 && $mark != 0xcc;
    $at += 2 + $long;
  }
  return;
}

# Puts a picture into the folder under a name made from what it holds and its size; returns the name. Pictures not
# asked for in a week go: a conversation read again brings its own back.
sub save {
  my ($folder, $type, $bytes) = @_;
  my $name = join('-', md5_hex($bytes), join('x', size_of($bytes)) || ()) . ".$type";
  my $path = "$folder/$name";
  if (-e $path) { utime undef, undef, $path; return $name }
  unless (-d $folder) { my $at = ''; for (split m{(?<=/)}, $folder) { $at .= $_; mkdir $at } }
  if (opendir my $d, $folder) { -M "$folder/$_" > 7 && unlink "$folder/$_" for grep { /^[0-9a-f]{32}[-.]/ } readdir $d }
  open my $f, '>:raw', "$path.$$" or return undef;
  print $f $bytes;
  close $f;
  rename "$path.$$", $path;
  return $name;
}

my ($mode, @args) = @ARGV;

if ($mode eq 'on') {
  my ($machine, $folder, @rest) = @args;
  # Git's perl would turn the other machine's paths into Windows ones.
  $ENV{MSYS2_ARG_CONV_EXCL} = '*';
  open my $far, '-|', 'hc', 'exec', '--on', $machine, '--timeout', '60', '--', 'perl', '-e', slurp($0), @rest or die "hc: $!";
  while (my $line = <$far>) {
    if ($line =~ /"images":/) {
      my $e = $json->decode($line);
      $_ = save($folder, $_->{type}, decode_base64($_->{data})) for @{ $e->{images} };
      $line = $json->encode($e) . "\n";
    }
    print $line;
  }
  close $far;
  exit($? >> 8);
}

if ($mode eq 'keep') {
  my ($folder, @files) = @args;
  for (@files) {
    my ($type) = /\.(\w+)$/;
    my $bytes = slurp($_);
    say_json({ file => defined $bytes ? save($folder, lc $type, $bytes) : undef });
  }
  exit;
}

if ($mode eq 'history') {
  open my $f, '<:raw', "$args[0]/history.jsonl" or exit;
  if ((my $over = (-s $f) - 4_194_304) > 0) { seek $f, $over, 0; <$f> }
  while (my $line = <$f>) {
    if ($line =~ /"contentHash":/ and my $e = eval { $json->decode($line) }) {
      for (values %{ $e->{pastedContents} }) {
        $_->{content} //= slurp("$args[0]/paste-cache/$_->{contentHash}.txt") if ($_->{contentHash} // '') =~ /^\w+$/;
        utf8::decode($_->{content}) if defined $_->{content} && !utf8::is_utf8($_->{content});
      }
      $line = $json->encode($e) . "\n";
    }
    print $line if $line =~ /\}\s*\z/;
  }
  exit;
}

if ($mode eq 'find') {
  my @found;
  for my $dir (glob '/proc/[0-9]*') {
    my $env = slurp("$dir/environ") or next;
    next unless "\0$env" =~ /\0HC_TERMINAL_ID=\Q$args[0]\E\0/;
    my $config = "\0$env" =~ /\0CLAUDE_CONFIG_DIR=([^\0]+)/ ? $1 : "$ENV{HOME}/.claude";
    my ($pid) = $dir =~ /(\d+)$/;
    my $s = session($config, $pid) or next;
    push @found, { pid => $pid, config => $config, at => $s->{startedAt} // 0 };
  }
  # A Claude Code started by another one inherits its terminal: the first is the one on screen.
  my ($first) = sort { $a->{at} <=> $b->{at} } @found;
  say_json($first // {});
  exit;
}

# A subagent's state, from the end of its transcript: whether its turn goes on, and its last tool.
sub state_of {
  my $path = shift;
  my $size = -s $path or return (1, '');
  open my $f, '<:raw', $path or return (0, '');
  # A line that holds a picture can be long.
  for my $back (65_536, 1_048_576, 8_388_608) {
    seek $f, $size > $back ? $size - $back : 0, 0;
    <$f> if $size > $back;
    my ($working, $doing);
    for (reverse grep { /"type":"(?:user|assistant)"/ } <$f>) {
      s/[A-Za-z0-9+\/=]{1000,}//g;
      my $e = eval { $json->decode($_) } or next;
      next unless ($e->{type} // '') =~ /^(?:user|assistant)$/;
      my $c = $e->{message}{content};
      $working //= $e->{type} eq 'user' ? text_of($c) !~ /^\[Request interrupted/
        : ($e->{message}{stop_reason} // 'tool_use') eq 'tool_use';
      last unless $working;
      my ($tool) = ref $c ? grep { $_->{type} eq 'tool_use' } @$c : ();
      next unless $tool;
      my ($gist) = grep { defined && !ref } @{ $tool->{input} }{qw(description command file_path path pattern url query prompt skill)};
      $doing = join ': ', $tool->{name}, defined $gist ? substr((split /\n/, $gist)[0] // '', 0, 200) : ();
      last;
    }
    return ($working, $doing // '') if defined $working;
  }
  return (0, '');
}

if ($mode eq 'agents') {
  my ($config, $pid, $known, $key) = @args;
  my ($folder, %seen);
  for (1 .. 45) {
    my $s = session($config, $pid);
    last if !$s || $s->{sessionId} ne $known;
    if (!$folder && opendir my $d, "$config/projects") {
      ($folder) = grep { -d } map { "$config/projects/$_/$known/subagents" } readdir $d;
    }
    my @names;
    if ($folder && opendir my $d, $folder) { @names = map { /^(.*)\.meta\.json$/ ? $1 : () } readdir $d }
    for my $id (@names) {
      my $path = "$folder/$id.jsonl";
      my $at = (stat $path)[9] // 0;
      my $mark = join ' ', $at, -s $path // 0, (stat "$folder/$id.meta.json")[9] // 0;
      next if $seen{$id} && $seen{$id}{mark} eq $mark;
      my $meta = eval { $json->decode(slurp("$folder/$id.meta.json")) } or next;
      # One left by an earlier run of this session does nothing any more.
      my ($working, $doing) = $meta->{finished} || $at < $s->{startedAt} / 1000 ? (0, '') : state_of($path);
      $seen{$id} = { mark => $mark, at => $at, row => { id => $id, name => $meta->{name} // $meta->{agentType}, about => $meta->{description},
        color => $meta->{color}, tool => $meta->{toolUseId}, teammate => ($meta->{taskKind} // '') eq 'in_process_teammate' ? 1 : 0,
        working => $working ? 1 : 0, doing => $working ? $doing : '' } };
    }
    my @rows = map { $json->encode($seen{$_}{row}) . "\n" }
      sort { $seen{$b}{row}{working} <=> $seen{$a}{row}{working} || $seen{$b}{at} <=> $seen{$a}{at} || $a cmp $b } keys %seen;
    my $now = md5_hex(@rows);
    if ($now ne $key) { say_json({ key => $now }); print @rows; exit }
    sleep 1;
  }
  say_json({ key => $key });
  exit;
}

use constant MOST => 4_000_000;    # bytes taken in one read
use constant LONG => 4000;         # characters of a tool's input or result that are passed on

sub text_of {
  my $c = shift;
  return $c // '' unless ref $c;
  return join "\n", grep { defined } map { ref $_ ? $_->{text} : $_ } @$c;
}
# The pictures of a message or a tool's result: their names in the folder, or, without one, what they
# hold.
my ($folder, @data, $sub);
sub images_of {
  my $c = shift;
  my @found;
  for my $i (ref $c ? grep { ref $_ && ($_->{type} // '') eq 'image' } @$c : ()) {
    my ($type) = ($i->{source}{media_type} // '') =~ m{^image/(png|jpeg|gif|webp)$} or next;
    my $data = $i->{source}{data} // '';
    $data = $data[$1] if $data =~ /^#(\d+)$/;
    push @found, $folder ? save($folder, $type, decode_base64($data)) : { type => $type, data => $data };
  }
  return @found ? (images => \@found) : ();
}
sub short { my $s = shift; length $s > LONG ? substr($s, 0, LONG) . "\n..." : $s }

sub user {
  my ($text, @images) = @_;
  # Typed by another agent with `hc send`.
  $text = $1 if $text =~ m{^<hc [^>]*>(.*)</hc>\s*$}s;
  # A subagent's orders.
  $text = $1 if $text =~ m{^<teammate-message[^>]*>\s*(.*?)\s*</teammate-message>\s*$}s;
  if ($text =~ m{<command-name>([^<]*)</command-name>}) {
    my $name = $1;
    my $rest = $text =~ m{<command-args>(.*?)</command-args>}s ? $1 : '';
    $text = $rest eq '' ? $name : "$name $rest";
  }
  elsif ($text =~ m{^<local-command-stdout>(.*?)</local-command-stdout>}s) {
    (my $out = $1) =~ s/\e\[[0-9;]*m//g;
    say_json({ kind => 'note', text => short($out) }) if $out =~ /\S/;
    return;
  }
  elsif ($text =~ m{^<bash-input>(.*?)</bash-input>}s) { $text = "! $1" }
  elsif ($text =~ m{^<bash-stdout>(.*?)</bash-stdout>}s) {
    say_json({ kind => 'note', text => short($1) }) if $1 =~ /\S/;
    return;
  }
  elsif ($text =~ /^\[Request interrupted/) { say_json({ kind => 'note', text => 'Interrupted' }); return }
  # Another Claude's message; those in JSON only say that it is idle.
  elsif ($text =~ /^Another Claude session sent a message:/) {
    my @said = grep { !/^\s*\{/ } $text =~ m{<teammate-message[^>]*>\s*(.*?)\s*</teammate-message>}gs;
    say_json({ kind => 'note', text => 'From another Claude: ' . short(join "\n", @said) }) if @said;
    return;
  }
  # What Claude Code itself tells the model: reminders, finished background tasks.
  elsif ($text =~ /^<[a-z][a-z-]*[ >]/) { return }
  $text =~ s{</?pasted_content[^>]*>\n?}{}g;
  # The pictures show in place of their marks.
  $text =~ s/\[Image #\d+\] ?//g if @images;
  say_json({ kind => 'user', text => $text, @images }) if @images || $text =~ /\S/;
}

sub entry {
  my $line = shift;
  return unless $line =~ /"type":"(?:user|assistant)"|"queued_command"|"compact_boundary"/;
  # Pictures are most of a transcript: they are set aside, and their second copy and the signatures
  # dropped, before the slow decoding.
  @data = ();
  $line =~ s/"data":"([A-Za-z0-9+\/=]{1000,})"/push @data, $1; "\"data\":\"#$#data\""/ge;
  $line =~ s/[A-Za-z0-9+\/=]{1000,}//g;
  my $e = eval { $json->decode($line) } or return;
  return if $e->{isSidechain} && !$sub || $e->{isMeta} || $e->{isCompactSummary};
  my $type = $e->{type} // '';
  if ($type eq 'system') {
    say_json({ kind => 'note', text => 'Conversation compacted' }) if ($e->{subtype} // '') eq 'compact_boundary';
  }
  elsif ($type eq 'attachment') {
    my $a = $e->{attachment};
    user(text_of($a->{prompt}), images_of($a->{prompt})) if ($a->{type} // '') eq 'queued_command' && ($a->{commandMode} // '') eq 'prompt';
  }
  elsif ($type eq 'assistant') {
    for my $c (@{ $e->{message}{content} // [] }) {
      say_json({ kind => 'text', text => $c->{text} }) if $c->{type} eq 'text' && $c->{text} =~ /\S/
        && $c->{text} ne 'No response requested.'; # Claude Code's own, after an interruption.
      # What Claude says of its progress is kept as thinking that is there to be shown.
      say_json({ kind => 'text', text => $c->{thinking} }) if $c->{type} eq 'thinking' && ($e->{thinkingDisplay} // '') eq 'updates' && $c->{thinking} =~ /\S/;
      next unless $c->{type} eq 'tool_use';
      my %input = map { my $v = $c->{input}{$_}; $_ => short(ref $v ? $plain->encode($v) : $v // '') } keys %{ $c->{input} // {} };
      say_json({ kind => 'tool', id => $c->{id}, name => $c->{name}, input => \%input });
    }
  }
  elsif ($type eq 'user') {
    my $content = $e->{message}{content};
    my @results = ref $content ? grep { $_->{type} eq 'tool_result' } @$content : ();
    # The questions of AskUserQuestion with their answers.
    my $r = $e->{toolUseResult};
    my @answers = ref $r eq 'HASH' && ref $r->{answers} eq 'HASH' && ref $r->{questions} eq 'ARRAY'
      ? (answers => [map { { header => $_->{header}, question => $_->{question}, answer => $r->{answers}{$_->{question}} } } @{ $r->{questions} }]) : ();
    say_json({ kind => 'result', id => $_->{tool_use_id}, text => short(text_of($_->{content})), images_of($_->{content}), @answers, error => $_->{is_error} ? JSON::PP::true : JSON::PP::false }) for @results;
    user(text_of(ref $content ? [grep { $_->{type} eq 'text' } @$content] : $content), images_of($content)) unless @results;
  }
}

(my ($config, $pid, $known, $offset), $folder) = @args;
(my $main = $known) =~ s{(/.*)}{};
$sub = $1;
my ($s, $file, $size);
# Waits up to 45 s for more, for another session (/clear, /resume) or for Claude Code to end.
for (1 .. 150) {
  $s = session($config, $pid) or do { say_json({ ended => JSON::PP::true }); exit };
  last if $s->{sessionId} ne $main;
  if (!$file && opendir my $d, "$config/projects") {
    ($file) = grep { -e } map { "$config/projects/$_/$known.jsonl" } readdir $d;
  }
  $size = $file ? -s $file : 0;
  last if $offset < 0 || $size > $offset;
  select undef, undef, undef, 0.3;
}
my $head = { session => $s->{sessionId} eq $main ? $known : $s->{sessionId}, cwd => $s->{cwd}, offset => $offset, start => JSON::PP::false,
  newline => (slurp("$config/keybindings.json") // '') =~ /"enter"\s*:\s*"chat:newline"/ ? JSON::PP::true : JSON::PP::false };
if ($s->{sessionId} ne $main || !$file) {
  $head->{offset} = 0 if $offset < 0 && !$file;
  $head->{start} = JSON::PP::true;
  say_json($head);
  exit;
}
my $first = $offset < 0;
$offset = $size + $offset if $first;
$offset = 0 if $offset < 0;
open my $f, '<:raw', $file or die "$file: $!";
seek $f, $offset, 0;
# Begun in the middle of a line, the rest of that line is passed over.
if ($first && $offset > 0) { my $rest = <$f>; $offset += length($rest // '') }
$head->{start} = $offset == 0 ? JSON::PP::true : JSON::PP::false if $first;
my @lines;
my $taken = 0;
while ($taken < MOST && defined(my $line = <$f>)) {
  last unless $line =~ /\n\z/;
  $taken += length $line;
  push @lines, $line;
}
$head->{offset} = $offset + $taken;
say_json($head);
entry($_) for @lines;
