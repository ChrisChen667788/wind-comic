"""Convert a Wind Comic experimental stream to an offline AAF composition.

The export carries timing only. It deliberately omits customer names, paths,
source locators and essence. It never resolves source URLs.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
from xml.etree import ElementTree

NS = "{http://www.amwa.tv/aaf/2.0}"
LANES = {"V1": "Picture", "A1": "Sound", "A2": "Sound"}
LIMIT = 8 * 1024 * 1024


def require(condition):
    if not condition:
        raise ValueError("invalid timing or structure")


def frame(value):
    require(re.fullmatch(r"[0-9]{1,10}", value or ""))
    n = int(value)
    require(n <= 2147483647)
    return n


def parse_timing(data):
    require(0 < len(data) <= LIMIT)
    text = data.decode("utf-8").strip(" \t\r\n\0")
    require(not re.search(r"<!|<\?(?!xml )", text))
    doc = ElementTree.fromstring(text)
    require(doc.tag == "AAF" and doc.get("generator", "").startswith("WindComic "))
    header, composition = doc
    require(header.tag == "Header" and composition.tag == "CompositionMob")
    rate = header.findtext("EditRate")
    require(re.fullmatch(r"[1-9][0-9]{0,2}/1", rate or ""))
    fps = int(rate[:-2])
    tracks = {}
    total = 0
    for slot in composition:
        if slot.tag in ("MobName", "StartTimecode"):
            continue
        name = slot.get(NS + "track")
        require(slot.tag == "TimelineMobSlot" and name in LANES and name not in tracks)
        require(slot.get(NS + "mediaKind") == LANES[name] and slot.findtext("EditRate") == rate)
        require([x.tag for x in slot] == ["EditRate", "Length", "Sequence"])
        rows = []
        for ix, node in enumerate(slot.find("Sequence")):
            total += 1
            require(total <= 10000 and node.tag == "SourceClip" and node.get(NS + "index") == str(ix))
            require(len(node.findall("StartFrame")) == 1 and len(node.findall("Length")) == 1)
            start, length = frame(node.findtext("StartFrame")), frame(node.findtext("Length"))
            require(length > 0 and start + length <= 2147483647)
            rows.append((start, length, ix + 1))
        rows.sort()
        require(rows and rows[-1][0] + rows[-1][1] == frame(slot.findtext("Length")))
        cursor = 0
        for start, length, _ in rows:
            # Do not silently shift overlapping narration or insert video gaps.
            require(start == cursor if name == "V1" else start >= cursor)
            cursor = start + length
        tracks[name] = rows
    require("V1" in tracks)
    return fps, tracks


def read_timing(source):
    import olefile
    require(not source.is_symlink() and source.is_file() and 0 < source.stat().st_size <= LIMIT)
    with olefile.OleFileIO(str(source), raise_defects=olefile.DEFECT_INCORRECT) as ole:
        require(ole.listdir() == [["WindComicAAF"]])
        require(0 < ole.get_size("WindComicAAF") <= LIMIT)
        return parse_timing(ole.openstream("WindComicAAF").read(LIMIT + 1))


def write_object(target, fps, tracks):
    import aaf2
    with aaf2.open(str(target), "w") as file:
        comp = file.create.CompositionMob("Wind Comic offline cut")
        file.content.mobs.append(comp)
        for slot_id, (lane, kind) in enumerate(LANES.items(), 1):
            if lane not in tracks:
                continue
            slot = comp.create_empty_sequence_slot(fps, slot_id, kind)
            slot.name = lane
            seq = slot.segment
            cursor = 0
            for start, length, number in tracks[lane]:
                if start > cursor:
                    seq.components.append(file.create.Filler(kind, start - cursor))
                alias = f"{lane}-{number:05d}"
                source = file.create.SourceMob(alias + "-offline")
                source.descriptor = file.create.TapeDescriptor()
                file.content.mobs.append(source)
                source.create_empty_slot(fps, kind, 1).segment.length = length
                master = file.create.MasterMob(alias)
                file.content.mobs.append(master)
                master.create_timeline_slot(fps, 1).segment = source.create_source_clip(1)
                seq.components.append(master.create_source_clip(1))
                cursor = start + length
            seq.length = cursor


def audit_object(target, fps, tracks):
    import aaf2
    verified = []
    with aaf2.open(str(target), "r") as file:
        composition, = file.content.compositionmobs()
        require(len(composition.slots) == len(tracks))
        seen = set()
        for slot in composition.slots:
            lane = slot.name
            require(lane in tracks and lane not in seen and slot.edit_rate == fps)
            require(slot.media_kind == LANES[lane] and slot.slot_id == list(LANES).index(lane) + 1)
            seen.add(lane)
            cursor, count = 0, 0
            for item in slot.segment.components:
                require(item.length > 0 and item.media_kind == LANES[lane])
                if isinstance(item, aaf2.components.SourceClip):
                    start, length, number = tracks[lane][count]
                    alias = f"{lane}-{number:05d}"
                    require(cursor == start and item.start == 0 and item.length == length)
                    require(item.mob.name == alias and item.slot.edit_rate == fps)
                    raw = item.slot.segment
                    require(raw.mob.name == alias + "-offline" and raw.slot.length == length)
                    verified.append(dict(alias=alias, lane=lane, index=number, start=start, frames=length))
                    count += 1
                else:
                    require(isinstance(item, aaf2.components.Filler) and lane != "V1")
                cursor += item.length
            require(count == len(tracks[lane]) and cursor == slot.length == slot.segment.length)
            require(cursor == tracks[lane][-1][0] + tracks[lane][-1][1])
        require(seen == set(tracks))
    return dict(format="wind-aaf-offline-1", fps=fps, tracks=len(seen), clips=verified,
                embeddedMedia=False, clientImport="unverified")


def convert(source, out):
    require(not out.exists() and not out.is_symlink() and out.parent.is_dir())
    fps, tracks = read_timing(source)
    with tempfile.TemporaryDirectory(dir=out.parent) as root:
        stage = Path(root) / "export"
        stage.mkdir(mode=0o700)
        target = stage / "timeline.aaf"
        write_object(target, fps, tracks)
        result = audit_object(target, fps, tracks)
        (stage / "relink.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        # Reserve a new directory exclusively. Do not replace existing files.
        out.mkdir(mode=0o700)
        for name in ("timeline.aaf", "relink.json"):
            with (stage / name).open("rb") as src, (out / name).open("xb") as dest:
                shutil.copyfileobj(src, dest)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        result = convert(args.source, args.output)
        print("AAF readback verified", result["tracks"], "tracks", len(result["clips"]), "clips")
    except ImportError:
        sys.exit("Install pyaaf2 and olefile in a private Python environment.")
    except Exception as exc:
        sys.exit("Conversion stopped. Check input, timing and output directory. " + type(exc).__name__)
