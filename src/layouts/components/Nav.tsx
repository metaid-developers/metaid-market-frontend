import { Dropdown, Menu, MenuProps, Space } from "antd";
import { history, useLocation } from "umi";
import { HomeOutlined, EditOutlined, DownOutlined, MenuOutlined } from "@ant-design/icons";
import { useMemo, useState } from "react";
import home1 from "@/assets/home1.svg";
import home2 from "@/assets/home2.svg";
import inscribe1 from "@/assets/Inscribe1.svg";
import inscribe2 from "@/assets/Inscribe2.svg";
import launch from "@/assets/launch.svg";
import bridge1 from "@/assets/bridge1.svg";
import bridge2 from "@/assets/bridge2.svg";
import swap1 from "@/assets/swap1.svg";
import swap2 from "@/assets/swap2.svg";
import book1 from "@/assets/book1.svg";
import book2 from "@/assets/book2.svg";
import Trans from "@/components/Trans";
type MenuItem = Required<MenuProps>["items"][number];

const items = [
  {
    label: "Market",
    key: "/",
    icon: home2,
    activeIvon: home1,
  },
  {
    label: "Inscribe",
    key: "/inscribe",
    icon: inscribe1,
    activeIvon: inscribe2,
  },
  {
    label: "Launch Me",
    key: "/launch",
    className: 'Launch',
    icon: launch,
    activeIvon: launch,
  },
  // Hidden from navigation until Bridge / Book / Swap are ready for public launch; direct /bridge, /book and /swap routes remain accessible.
  // {
  //   label: "Bridge",
  //   key: "/bridge",
  //   icon: bridge2,
  //   activeIvon: bridge1,
  // },
  // {
  //   label: "Book",
  //   key: "/book",
  //   icon: book2,
  //   activeIvon: book1,
  // },
  // {
  //   label: "Swap",
  //   key: "/swap",
  //   icon: swap2,
  //   activeIvon: swap1,
  // },
];
export default () => {
  const location = useLocation();
  const path = location.pathname;
  const isItemActive = (key: string) =>
    path === key ||
    (key === "/bridge" && path.startsWith("/bridge/")) ||
    (key === "/swap" && path.startsWith("/swap/")) ||
    (key === "/book" && path.startsWith("/book/"));
  const onClick = (key: string) => {
    history.push(key);
  };
  return (<>
    <Space className="navs">
      {items.map((item) => (
        <div
          onClick={() => onClick(item.key)}
          className={`nav ${item.className || ""} ${isItemActive(item.key) ? "active" : ""}`}
          key={item.key}
        >
          <img
            className="icon"
            src={isItemActive(item.key) ? item.activeIvon : item.icon}
            alt=""
          />{" "}
          <span className="text"><Trans>{item.label}</Trans></span>
        </div>
      ))}
    </Space>
    <Dropdown className="DropdownMenu" menu={{
      items: items.map(item => {
        return {
          key: item.key,
          label: <div
            onClick={() => onClick(item.key)}
            className={`nav ${item.className || ""} ${isItemActive(item.key) ? "active" : ""}`}
            key={item.key}
          >
            <img
              className="icon"
              src={isItemActive(item.key) ? item.activeIvon : item.icon}
              alt=""
            />{" "}
            <span className="text">{item.label}</span>
          </div>
        }
      })
    }}>
      <a onClick={(e) => e.preventDefault()}>
        <Space>

          <MenuOutlined />
        </Space>
      </a>
    </Dropdown></>
  );
};
